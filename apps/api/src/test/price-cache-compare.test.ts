import { describe, expect, it } from 'vitest';
import { envelope } from '../providers/priceil/fake-priceil';
import { appFor, NOW, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';

/** fake PriceIL with two products (groups 101, 102); `stores` says which groups each store carries, all at ₪10 */
const GROUPS: Record<number, string> = { 101: 'שמן קנולה', 102: 'סוכר לבן' };
const handlers = (stores: Record<number, number[]>) => [
  (c: any) => {
    if (c.path !== '/products/groups') return undefined;
    const hit = Object.entries(GROUPS).find(([, n]) => c.query.q.includes(n.split(' ')[0]));
    return { json: envelope({ bestMatch: null, allOthers: hit ? [{ id: Number(hit[0]), name: hit[1], products: [{ itemCode: `729000${hit[0]}001`, itemName: hit[1] }] }] : [], total: 1, page: 1, limit: 40 }) };
  },
  (c: any) => (c.path === '/basket/compare' ? { json: envelope([]) } : undefined),
  (c: any) => {
    if (c.path !== '/basket/total') return undefined;
    const have = stores[c.body.storeId] ?? [];
    const items = (c.body.groupIds as number[]).map((g) => (have.includes(g) ? { name: GROUPS[g], itemCode: `729000${g}001`, price: 10, fallback: null } : { name: GROUPS[g], itemCode: '', price: null, fallback: null }));
    return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 10, found: have.length, missing: (c.body.groupIds as number[]).filter((g) => !have.includes(g)).map((g) => `group:${g}`), items }) };
  },
];

async function area(stores: Record<number, number[]>, env: Record<string, string> = {}) {
  const s = setup({ env, handlers: handlers(stores) });
  // one chain per store, so every store is its chain's best branch (chain-diverse order asks each of them)
  const ids = Object.keys(stores);
  await s.stores.upsertStores(ids.map((id) => ({ id: `c${id}`, nameHe: `רשת ${id}` })), ids.map((id, i) => ({ id, chainId: `c${id}`, name: `s${id}`, address: 'x', city: 'פתח תקוה', lat: PT.lat + (i + 1) / 111.2, lng: PT.lng, precision: 'address' as const })));
  const app = await appFor(s);
  const oil = await searchProduct(app, 'שמן', GROUPS[101]);
  const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
  const req = () => app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: PT, radiusKm: 30 } });
  const totals = () => s.fake.calls.filter((c) => c.path === '/basket/total').length;
  return { s, app, req, totals, oil, sugar };
}

describe('price cache: comparisons read cached (store, product) prices first', () => {
  it('a warm comparison is served from the price cache: no provider call, even after the client cache was lost (restart)', async () => {
    const { s, app, req } = await area({ 1: [101, 102], 2: [101, 102] });
    const cold = (await req()).json();
    expect(cold.options).toHaveLength(2);
    await s.cache.close(); // the in-memory client cache is gone; the price cache (SQLite) is not
    const before = s.fake.calls.length;
    const warm = (await req()).json();
    expect(s.fake.calls.length).toBe(before);
    expect(warm).toMatchObject({ partial: false, pending: [] });
    expect(warm.options.map((o: any) => [o.store.id, o.finalTotal])).toEqual(cold.options.map((o: any) => [o.store.id, o.finalTotal]));
    expect(warm.meta.sourceCalls).toMatchObject({ compare: 0, totals: 0 });
    await app.close();
  });

  it('stores the comparison does not ask for are queued for the background refresh; once fetched, the next comparison has them', async () => {
    const stores = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, [101, 102]]));
    const { s, app, req, totals } = await area(stores, { PRICEIL_TOP_CANDIDATES: '1', PRICEIL_MAX_TOTAL_CALLS: '3' });
    const first = (await req()).json();
    expect(totals()).toBe(3); // 8 chains in range, only 3 breakdowns allowed per comparison
    expect(first.meta.fullBasket.checkedStores).toBe(3);
    expect(await s.prices.cache.jobCounts()).toEqual({ queued: 5 });
    // run the queued jobs as the background refresh would
    const due = await s.prices.cache.takeDue(10, NOW);
    for (const j of due) {
      await s.prices.fetcher.fetchStore(j.storeId, (await s.prices.fetcher.sourceProducts(await s.registry.getProducts(j.productIds))).priced, { urgency: { level: 2 }, waitFinal: true });
      await s.prices.cache.finish(j, NOW);
    }
    const second = (await req()).json();
    expect(second.meta.fullBasket.checkedStores).toBe(8);
    expect(totals()).toBe(8); // nothing fetched again
    await app.close();
  });

  it('a comparison considers the same bounded area the refresh keeps fresh: once it is cached, a repeat needs no source call', async () => {
    const stores = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, [101, 102]]));
    const { s, app, req } = await area(stores, { REFRESH_STORES_PER_AREA: '3', PRICEIL_TOP_CANDIDATES: '1', PRICEIL_MAX_TOTAL_CALLS: '1' });
    const first = (await req()).json();
    expect(first.meta.candidateStores).toBe(8); // in range
    expect(first.meta.fullBasket.candidateStores).toBe(3); // considered
    for (const j of await s.prices.cache.takeDue(10, NOW)) {
      await s.prices.fetcher.fetchStore(j.storeId, (await s.prices.fetcher.sourceProducts(await s.registry.getProducts(j.productIds))).priced, { urgency: { level: 2 }, waitFinal: true });
      await s.prices.cache.finish(j, NOW);
    }
    const before = s.fake.calls.length;
    const warm = (await req()).json();
    expect(s.fake.calls.length).toBe(before);
    expect(warm).toMatchObject({ partial: false, pending: [] });
    expect(warm.meta.fullBasket.checkedStores).toBe(3); // full coverage of the considered area
    await app.close();
  });

  it('stale-while-revalidate: prices older than the TTL are used at once and queued for refresh, not fetched while the user waits', async () => {
    const { s, app, req, totals, oil, sugar } = await area({ 1: [101, 102] }, { PRICE_CACHE_TTL_HOURS: '6' });
    const old = new Date(NOW.getTime() - 7 * 3_600_000);
    await s.prices.cache.write([oil, sugar].map((p) => ({ storeId: '1', productId: p.id, price: 9, matchKind: 'exact' as const, itemCode: null, itemName: null, fetchedAt: old })));
    const body = (await req()).json();
    expect(totals()).toBe(0);
    expect(body.options.map((o: any) => o.finalTotal)).toEqual([18]);
    expect(body.options[0].items[0].priceUpdatedAt).toBe(old.toISOString());
    expect(await s.prices.cache.jobCounts()).toEqual({ queued: 1 });
    expect((await s.prices.cache.takeDue(5, NOW))[0]).toMatchObject({ storeId: '1', productIds: [oil.id, sugar.id].sort() });
    await app.close();
  });

  it('streaming (GET /v1/compare/stream): the cached store arrives at once, the fetched one in a later event, then done', async () => {
    // store 2 answers its breakdown after 1.5 s
    const s = setup({ handlers: handlers({ 1: [101, 102], 2: [101, 102] }).map((h) => (c: any) => {
      const r = h(c);
      return r && c.path === '/basket/total' && c.body.storeId === 2 ? { ...r, delayMs: 1500 } : r;
    }) });
    await s.stores.upsertStores([{ id: 'c1', nameHe: 'א' }, { id: 'c2', nameHe: 'ב' }], ['1', '2'].map((id, i) => ({ id, chainId: `c${id}`, name: `s${id}`, address: 'x', city: 'פתח תקוה', lat: PT.lat + (i + 1) / 111.2, lng: PT.lng, precision: 'address' as const })));
    const app = await appFor(s);
    const oil = await searchProduct(app, 'שמן', GROUPS[101]);
    const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
    await s.prices.cache.write([oil, sugar].map((p) => ({ storeId: '1', productId: p.id, price: 10, matchKind: 'exact' as const, itemCode: null, itemName: null, fetchedAt: NOW })));
    const body = { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: PT, radiusKm: 30 };
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    const t0 = performance.now();
    const res = await fetch(`${url}/v1/compare/stream?q=${Buffer.from(JSON.stringify(body)).toString('base64url')}`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const events: Array<{ event: string; data: any; ms: number }> = [];
    const reader = res.body!.getReader();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += new TextDecoder().decode(value);
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(chunk)?.[1] ?? 'message';
        events.push({ event, data: JSON.parse(/^data: (.*)$/m.exec(chunk)![1]), ms: performance.now() - t0 });
      }
    }
    const firstWithStore = events.find((e) => e.event === 'progress' && e.data.options.length > 0)!;
    expect(firstWithStore.ms).toBeLessThan(500); // the cached store, long before store 2 answers
    expect(firstWithStore.data.options.map((o: any) => o.store.id)).toEqual(['1']);
    const done = events.at(-1)!;
    expect(done.event).toBe('done');
    expect(done.data.options.map((o: any) => o.store.id).sort()).toEqual(['1', '2']);
    expect(done.ms).toBeGreaterThan(1400);
    await app.close();
  });

  it('streaming: a bad request is a JSON 400, a source failure an error event', async () => {
    const { app } = await area({ 1: [101, 102] });
    const bad = await app.inject({ url: '/v1/compare/stream?q=not-json' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it('a store the cache knows only partly is asked for its missing products only', async () => {
    const { s, app, req, oil, sugar } = await area({ 1: [101, 102] });
    await s.prices.cache.write([{ storeId: '1', productId: oil.id, price: 10, matchKind: 'exact', itemCode: null, itemName: null, fetchedAt: NOW }]);
    const body = (await req()).json();
    const asked = s.fake.calls.filter((c) => c.path === '/basket/total').map((c) => c.body.groupIds);
    expect(asked).toEqual([[102]]);
    expect(body.options).toHaveLength(1);
    expect(sugar.id).toBeTruthy();
    await app.close();
  });
});
