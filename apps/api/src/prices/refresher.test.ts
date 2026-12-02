import { describe, expect, it } from 'vitest';
import { envelope } from '../providers/priceil/fake-priceil';
import { appFor, NOW, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';
import { buildApp } from '../app';
import { NominatimGeocoder } from '../geocode/geocoder';
import { straightLineDistance } from '../repos/stores';
import { PREWARM_PRIORITY, PriceRefresher } from './refresher';

const GROUPS: Record<number, string> = { 101: 'שמן קנולה', 102: 'סוכר לבן' };
const handlers = (fail: Set<string> = new Set()) => [
  (c: any) => {
    if (c.path !== '/products/groups') return undefined;
    const hit = Object.entries(GROUPS).find(([, n]) => c.query.q.includes(n.split(' ')[0]));
    return { json: envelope({ bestMatch: null, allOthers: hit ? [{ id: Number(hit[0]), name: hit[1], products: [{ itemCode: `729000${hit[0]}001`, itemName: hit[1] }] }] : [], total: 1, page: 1, limit: 40 }) };
  },
  (c: any) => {
    if (c.path !== '/basket/total') return undefined;
    if (fail.has(String(c.body.storeId))) return { status: 404, json: { success: false, statusCode: 404, message: 'Store not found', timestamp: 'x' } };
    const items = (c.body.groupIds as number[]).map((g) => ({ name: GROUPS[g], itemCode: `729000${g}001`, price: 10, fallback: null }));
    return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 10, found: items.length, missing: [], items }) };
  },
];
const CONFIG = { PRICE_CACHE_TTL_HOURS: 6, PRICEIL_BATCH_SIZE: 10, REFRESH_PLAN_MINUTES: 10, REFRESH_LOG_DAYS: 30, REFRESH_STORES_PER_AREA: 40, REFRESH_MAX_ATTEMPTS: 2, CITY_LEVEL_MIN_DISTANCE_KM: 2 };
const TA = { lat: 32.0809, lng: 34.7806 };

async function world(fail?: Set<string>) {
  const s = setup({ handlers: handlers(fail) });
  // two areas: three stores near Petah Tikva (PT), one in Tel Aviv
  await s.stores.upsertStores(
    [{ id: 'c1', nameHe: 'א' }, { id: 'c2', nameHe: 'ב' }, { id: 'c3', nameHe: 'ג' }, { id: 'c4', nameHe: 'ד' }],
    [
      { id: '1', chainId: 'c1', name: 's1', address: 'x', city: 'פתח תקוה', lat: PT.lat + 0.5 / 111.2, lng: PT.lng, precision: 'address' as const },
      { id: '2', chainId: 'c2', name: 's2', address: 'x', city: 'פתח תקוה', lat: PT.lat + 1 / 111.2, lng: PT.lng, precision: 'address' as const },
      { id: '3', chainId: 'c3', name: 's3', address: 'x', city: 'פתח תקוה', lat: PT.lat + 2 / 111.2, lng: PT.lng, precision: 'address' as const },
      { id: '4', chainId: 'c4', name: 's4', address: 'x', city: 'תל אביב', lat: TA.lat, lng: TA.lng, precision: 'address' as const },
    ],
  );
  const app = await appFor(s);
  const oil = await searchProduct(app, 'שמן', GROUPS[101]);
  const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
  const refresher = new PriceRefresher({ cache: s.prices.cache, fetcher: s.prices.fetcher, stores: s.stores, registry: s.registry, sourceName: 'priceil', config: CONFIG, now: () => NOW, popular: [{ name: 'p', barcodes: ['729000101001'], areas: [{ ...TA, radiusKm: 1 }] }] });
  return { s, app, refresher, oil, sugar };
}
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe('background price refresh', () => {
  it('plans by expected user value: recent and frequent baskets first, then popular ones; nearest stores first within an area', async () => {
    const { s, app, refresher, oil, sugar } = await world();
    await s.prices.cache.logCompare([oil.id], PT.lat, PT.lng, 1.5, days(20)); // old: worth exp(-20/7) ≈ 0.06
    await s.prices.cache.logCompare([oil.id, sugar.id], PT.lat, PT.lng, 3, days(1)); // recent, twice: ≈ 1.7
    await s.prices.cache.logCompare([oil.id, sugar.id], PT.lat, PT.lng, 3, days(2));
    const n = await refresher.plan();
    expect(n).toBeGreaterThan(0);
    const order = (await s.prices.cache.takeDue(50, NOW)).map((j) => `${j.storeId}:${j.productIds.length}`);
    // the recent 2-product basket at the 3 PT stores (nearest first), then the popular basket in Tel Aviv (0.5), then the old one (0.06)
    expect(order).toEqual(['1:2', '2:2', '3:2', '4:1', '1:1', '2:1']);
    await app.close();
  });

  it('only missing or stale prices are planned; fresh ones are left alone', async () => {
    const { s, app, refresher, oil } = await world();
    await s.prices.cache.logCompare([oil.id], PT.lat, PT.lng, 1.5, days(1));
    await s.prices.cache.write([
      { storeId: '1', productId: oil.id, price: 9, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: new Date(NOW.getTime() - 3_600_000) }, // fresh
      { storeId: '2', productId: oil.id, price: 9, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: new Date(NOW.getTime() - 7 * 3_600_000) }, // stale
    ]);
    await refresher.plan();
    expect((await s.prices.cache.takeDue(50, NOW)).map((j) => j.storeId).filter((id) => id !== '4')).toEqual(['2']);
    await app.close();
  });

  it('running jobs fills the cache; a store that keeps failing backs off and is given up after REFRESH_MAX_ATTEMPTS', async () => {
    const { s, app, refresher, oil, sugar } = await world(new Set(['3']));
    await s.prices.cache.logCompare([oil.id, sugar.id], PT.lat, PT.lng, 3, days(1));
    await refresher.plan();
    while (await refresher.runDue(1)) { /* run every due job */ }
    const cached = await s.prices.cache.read(['1', '2', '3'], [oil.id, sugar.id]);
    expect([...cached.keys()].sort()).toEqual(['1', '2']);
    expect(await s.prices.cache.jobCounts()).toMatchObject({ done: 3, queued: 1 }); // store 3 failed once: retried in 5 min
    const later = new PriceRefresher({ ...(refresher as any).d, now: () => new Date(NOW.getTime() + 6 * 60_000) });
    await later.runDue(5);
    expect(await s.prices.cache.jobCounts()).toMatchObject({ done: 3, failed: 1 });
    await app.close();
  });

  it("a comparison's own misses outrank everything the planner queued", async () => {
    const { s, app, refresher, oil, sugar } = await world();
    await s.prices.cache.logCompare([oil.id], PT.lat, PT.lng, 3, days(1));
    await refresher.plan(); // priorities >= 10
    // store 4 has stale prices: the comparison uses them and queues their refresh with its own priority
    const old = new Date(NOW.getTime() - 7 * 3_600_000);
    await s.prices.cache.write([oil, sugar].map((p) => ({ storeId: '4', productId: p.id, price: 9, matchKind: 'exact' as const, itemCode: null, itemName: null, fetchedAt: old })));
    await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: TA, radiusKm: 1, topN: 5 } });
    const first = (await s.prices.cache.takeDue(1, NOW))[0];
    expect(first.priority).toBeLessThan(10);
    await app.close();
  });

  it('pre-warm: setting a location queues that area at once — the basket first, then the popular products; nearest stores first', async () => {
    const { s, app, refresher, oil, sugar } = await world();
    const n = await refresher.prewarm({ ...PT, radiusKm: 3, productIds: [sugar.id] });
    expect(n).toBe(6); // 3 stores × (the user's basket, then the popular basket's oil)
    const jobs = await s.prices.cache.takeDue(50, NOW);
    expect(jobs.map((j) => `${j.storeId}:${j.productIds.join()}`)).toEqual([`1:${sugar.id}`, `2:${sugar.id}`, `3:${sugar.id}`, `1:${oil.id}`, `2:${oil.id}`, `3:${oil.id}`]);
    // background priority: behind a comparison's own jobs (0-2), ahead of everything the planner queues (>= 10)
    for (const j of jobs) expect(j.priority).toBeGreaterThanOrEqual(PREWARM_PRIORITY);
    for (const j of jobs) expect(j.priority).toBeLessThan(10);
    // the same area again within 10 minutes queues nothing
    expect(await refresher.prewarm({ ...PT, radiusKm: 3, productIds: [sugar.id] })).toBe(0);
    await app.close();
  });

  it('pre-warm: fresh prices are not queued again, and a planned job is raised to pre-warm priority', async () => {
    const { s, app, refresher, oil } = await world();
    await s.prices.cache.logCompare([oil.id], PT.lat, PT.lng, 3, days(20));
    await refresher.plan();
    await s.prices.cache.write([{ storeId: '1', productId: oil.id, price: 9, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: new Date(NOW.getTime() - 3_600_000) }]);
    await refresher.prewarm({ ...PT, radiusKm: 3, productIds: [oil.id] });
    const jobs = await s.prices.cache.takeDue(50, NOW);
    expect(jobs.filter((j) => j.priority < 10).map((j) => j.storeId)).toEqual(['2', '3']);
    await app.close();
  });

  it('POST /v1/areas/prepare: area name from the nearest stores, pre-warm queued (real source)', async () => {
    const { s, app, refresher, sugar } = await world();
    await app.close();
    const api = await buildApp({ env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => NOW, prices: s.prices, refresher: { status: () => refresher.status(), prewarm: (a) => refresher.prewarm(a) } });
    const r = await api.inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: PT, radiusKm: 3, productIds: [sugar.id] } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ area: 'פתח תקוה', prewarm: { enabled: true, queued: 6 } });
    // far from every store: no area name
    const far = await api.inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: { lat: 29.55, lng: 34.95 }, radiusKm: 3 } });
    expect(far.json()).toEqual({ area: null, prewarm: { enabled: true, queued: 0 } });
    await api.close();
  });
});
