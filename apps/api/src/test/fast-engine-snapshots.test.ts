import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { areaSnapshots } from '../compare/snapshots';
import { rankOptions, storesToDetail } from '../engine/rank';
import { PriceFileRepository } from '../prices/files/repo';
import { PromotionRepository } from '../transparency/repo';
import { AREA_NOW, basketOf, CENTRE, code, OLD_FILE_STORE, syntheticArea, unit, type SyntheticArea } from './synthetic-area';

/**
 * Phase 11 Layer 3, stage B (docs/PHASE11_LAYER3_DESIGN.md sections 3, 4 and 6; DECISIONS.md D-46): the area snapshots on the
 * request path, the extra stores of FAST_ENGINE_STORES, area preparation and start-up warm-up, and the streamed first store. The
 * golden corpus (fast-engine-golden.test.ts) checks that the answers equal the classic path's; this file checks the lifecycle.
 */
const H = 3_600_000;
const open: SyntheticArea[] = [];
afterEach(async () => {
  for (const a of open.splice(0)) await a.close();
});
async function area(o: Parameters<typeof syntheticArea>[0] = {}) {
  const a = await syntheticArea({ ...o, env: { FAST_ENGINE: 'on', ...o.env } });
  open.push(a);
  return a;
}
const compare = async (a: SyntheticArea, payload: object) => {
  const res = await a.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
  expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
  return res.json();
};
/** a line of an option priced as the store lists it (its own barcode, no size conversion), so its unitPrice is the stored price */
const plainLine = (o: any) => o.items.find((i: any) => i.priceSource === 'exact' && !i.match && !/ירק טרי/.test(i.nameHe));

describe('area snapshots on the fast path (Phase 11 Layer 3, stage B)', () => {
  it('a repeat comparison reads no database; a price_cache write is seen by the next comparison', async () => {
    const a = await area();
    const payload = { items: basketOf(a, 'cache', 25), location: CENTRE, radiusKm: 10, preferences: { rankingMode: 'cheapest' } };
    const first = await compare(a, payload);
    expect(first.meta.engine).toBe('fast');
    expect(first.meta.snapshotAgeMs).toBeNull(); // new area: read from SQLite
    a.setClock(new Date(AREA_NOW.getTime() + 5000));
    const again = await compare(a, payload);
    expect(again.meta.snapshotAgeMs).toBe(5000);
    expect(again.options).toEqual(first.options);
    const option = again.options.find((o: any) => ['c2', 'c3'].includes(o.store.chainId) && plainLine(o));
    const line = plainLine(option);
    const [row] = await a.s.prices.cache.read([option.store.id], [line.productId]).then((m) => [...m.get(option.store.id)!.values()]);
    await a.s.prices.cache.write([{ ...row, price: Math.round(row.price! * 50) / 100 }]);
    expect(a.snapshots.stats().invalidations).toBe(1);
    const after = await compare(a, payload);
    expect(after.meta.snapshotAgeMs).toBeNull(); // this store was read again
    const changed = after.options.find((o: any) => o.store.id === option.store.id).items.find((i: any) => i.productId === line.productId);
    expect(changed.unitPrice).toBe(Math.round(row.price! * 50) / 100);
    // and the classic path agrees on the new price
    a.s.env.FAST_ENGINE = 'off';
    const classic = await compare(a, payload);
    expect(classic.options.find((o: any) => o.store.id === option.store.id).items.find((i: any) => i.productId === line.productId).unitPrice).toBe(changed.unitPrice);
  });

  it('a price file applied (a delta) is seen by the next comparison', async () => {
    const a = await area();
    const payload = { items: basketOf(a, 'files', 25), location: CENTRE, radiusKm: 10, topN: 20, preferences: { rankingMode: 'cheapest' } };
    const first = await compare(a, payload);
    // (not the store whose file is past the age: a newer file would bring it back to its file prices)
    const option = first.options.find((o: any) => o.store.chainId === 'cf' && o.store.id !== OLD_FILE_STORE && plainLine(o));
    expect(option, 'a cf store in the answer').toBeTruthy();
    const line = plainLine(option);
    const i = a.products.findIndex((p) => p.id === line.productId);
    const files = new PriceFileRepository(a.s.h.raw);
    const at = new Date(AREA_NOW.getTime() - H);
    const newPrice = Math.round(line.unitPrice * 60) / 100;
    files.applyDelta(files.startRun('cf', 'delta', AREA_NOW), { chainId: 'cf', fileStoreId: option.store.id, kind: 'Price', fileName: `Price-${option.store.id}`, publishedAt: at, hash: `d${option.store.id}`, bytes: 1 }, [option.store.id],
      [{ barcode: code(i), price: newPrice, isWeighted: false, internalCode: false, name: line.nameHe, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null }], AREA_NOW);
    const after = await compare(a, payload);
    expect(after.meta.snapshotAgeMs).toBeNull();
    const price = (r: any) => r.options.find((o: any) => o.store.id === option.store.id).items.find((x: any) => x.productId === line.productId).unitPrice;
    expect(price(after)).toBe(newPrice);
    a.s.env.FAST_ENGINE = 'off';
    expect(price(await compare(a, payload))).toBe(newPrice);
  });

  it('promotions are held too (D-48): a new promotion file is seen by the next comparison, which still equals the classic answer', async () => {
    const a = await area();
    const payload = { items: basketOf(a, 'promo', 25), location: CENTRE, radiusKm: 10, topN: 20, preferences: { rankingMode: 'cheapest' } };
    await compare(a, payload);
    const warm = await compare(a, payload);
    expect(warm.meta.snapshotAgeMs).not.toBeNull(); // prices, files and promotions all from memory
    const option = warm.options.find((o: any) => o.store.chainId === 'c1' && plainLine(o));
    const line = plainLine(option);
    const i = a.products.findIndex((p) => p.id === line.productId);
    const c1 = a.stores.filter((s) => s.chainId === 'c1').map((s) => s.id);
    const repo = new PromotionRepository(a.s.h.db);
    await repo.replaceStoreFile(
      { chainId: 'c1', fileStoreId: c1[0], storeIds: c1, fileName: 'f2', publishedAt: new Date(AREA_NOW.getTime() - H), fetchedAt: AREA_NOW, hash: 'h2' },
      [{ promoId: '99', description: 'מבצע חדש', clubId: '0', rewardType: '3', rule: 'unit_price', discountedPrice: 0.5, discountRate: null, minQty: null, maxQty: null, minPurchase: null, maxApplications: null, startsAt: new Date(AREA_NOW.getTime() - 24 * H), endsAt: new Date(AREA_NOW.getTime() + 24 * H), barcodes: [code(i)], raw: {} }],
      {},
    );
    const after = await compare(a, payload);
    expect(after.meta.snapshotAgeMs).toBeNull();
    const changed = after.options.find((o: any) => o.store.id === option.store.id).items.find((x: any) => x.productId === line.productId);
    expect(changed.finalTotal).toBe(Math.round(0.5 * changed.qty * 100) / 100);
    a.s.env.FAST_ENGINE = 'off';
    const classic = await compare(a, payload);
    for (const k of ['sourceCalls', 'engine', 'snapshotAgeMs']) {
      delete after.meta[k];
      delete classic.meta[k];
    }
    expect(after).toEqual(classic);
  });

  it('POST /v1/areas/prepare builds the snapshot, so the first comparison there reads no database', async () => {
    const a = await area();
    const items = basketOf(a, 'prep', 25);
    const prep = await a.app.inject({ method: 'POST', url: '/v1/areas/prepare', payload: { location: CENTRE, radiusKm: 10, productIds: items.map((x) => x.productId) } });
    expect(prep.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50)); // the preparation runs after the answer
    expect(a.snapshots.stats().rows).toBeGreaterThan(0);
    const res = await compare(a, { items, location: CENTRE, radiusKm: 10 });
    expect(res.meta.snapshotAgeMs).not.toBeNull();
  });

  it('start-up warm-up prepares the areas compared most in the last 7 days', async () => {
    const a = await area();
    const items = basketOf(a, 'warm', 10);
    await compare(a, { items, location: CENTRE, radiusKm: 10 }); // logged in compare_log
    // a restart: a second app over the same database, empty snapshots, warm-up on
    const snapshots = areaSnapshots(a.s.env, a.s.h);
    const app = await buildApp({ ...a.deps, snapshots, warmUpSnapshots: true });
    try {
      await app.ready();
      for (let i = 0; i < 50 && !snapshots.stats().rows; i++) await new Promise((r) => setTimeout(r, 10));
      expect(snapshots.stats()).toMatchObject({ areas: 1 });
      const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items, location: CENTRE, radiusKm: 10 } });
      expect(res.json().meta.snapshotAgeMs).not.toBeNull();
    } finally {
      await app.close();
    }
  });

  it('FAST_ENGINE_STORES: stores past the refresh set count only when fully known, and are never pending or queued', async () => {
    // 50 stores 0.19 km apart (all within 10 km); the refresh set is the nearest 40
    const a = await area({ stores: 50, spacingKm: 0.19, env: { FAST_ENGINE_STORES: '50' } });
    const items = basketOf(a, 'extra', 10, false);
    const extras = a.stores.slice(40).map((s) => s.id);
    // one extra store loses a basket product's row: not fully known, so it is left out (not pending)
    const unknown = extras[3];
    a.s.h.raw.prepare('DELETE FROM price_cache WHERE store_id = ? AND product_id = ?').run(unknown, items[0].productId);
    a.snapshots.invalidate('all');
    const fast = await compare(a, { items, location: CENTRE, radiusKm: 10 });
    expect(fast.meta.engine).toBe('fast');
    expect(fast.pending).not.toContain(unknown);
    for (const id of extras) expect(fast.pending).not.toContain(id);
    const shown = [...fast.options, ...(fast.meta.partialOptions ?? [])].map((o: any) => o.store.id);
    expect(shown).not.toContain(unknown);
    expect(fast.meta.evaluatedStores).toBeGreaterThan(40); // the known extras are priced
    const jobs = a.s.h.raw.prepare('SELECT DISTINCT store_id FROM fetch_jobs').all() as Array<{ store_id: string }>;
    for (const j of jobs) expect(extras).not.toContain(j.store_id);
    // the classic path still looks at the nearest 40 only
    a.s.env.FAST_ENGINE = 'off';
    const classic = await compare(a, { items, location: CENTRE, radiusKm: 10 });
    expect(classic.meta.evaluatedStores).toBeLessThanOrEqual(41);
  });

  it('the stream sends the most promising store first, then the whole answer, which equals the POST answer', async () => {
    const a = await area();
    const payload = { items: basketOf(a, 'stream', 25), location: CENTRE, radiusKm: 10 };
    const posted = await compare(a, payload);
    const res = await a.app.inject({ url: `/v1/compare/stream?q=${Buffer.from(JSON.stringify(payload)).toString('base64url')}` });
    const events = res.body.split('\n\n').filter(Boolean).map((e) => ({ event: /^event: (.*)$/m.exec(e)![1], data: JSON.parse(/^data: (.*)$/m.exec(e)![1]) }));
    expect(events.map((e) => e.event)).toEqual(['progress', 'done']);
    expect(events[0].data.options).toHaveLength(1);
    expect(events[0].data.meta.engine).toBe('fast');
    const done = structuredClone(events[1].data);
    delete done.meta.durationMs;
    delete done.meta.snapshotAgeMs;
    const p = structuredClone(posted);
    delete p.meta.durationMs;
    delete p.meta.snapshotAgeMs;
    expect(done).toEqual(p);
    expect(done.options.map((o: any) => o.store.id)).toContain(events[0].data.options[0].store.id);
  });
});

describe('the streamed first store when no store carries the whole basket (Phase 11 Layer 3, D-48)', () => {
  it('the partial store the list leads with is sent first, marked partial, then the whole answer', async () => {
    const a = await area();
    let payload: any = null;
    for (let seed = 0; seed < 40 && !payload; seed++) {
      const p = { items: basketOf(a, `partial${seed}`, 50), location: CENTRE, radiusKm: 10 };
      const body = await compare(a, p);
      if (body.options.length && body.options.every((o: any) => !o.complete)) payload = p;
    }
    expect(payload, 'a 50-item basket no store carries whole').toBeTruthy();
    const res = await a.app.inject({ url: `/v1/compare/stream?q=${Buffer.from(JSON.stringify(payload)).toString('base64url')}` });
    const events = res.body.split('\n\n').filter(Boolean).map((e) => ({ event: /^event: (.*)$/m.exec(e)![1], data: JSON.parse(/^data: (.*)$/m.exec(e)![1]) }));
    expect(events.map((e) => e.event)).toEqual(['progress', 'done']);
    const [first] = events[0].data.options;
    expect(first.complete).toBe(false);
    expect(first.missingItems.length).toBeGreaterThan(0);
    expect(first.basketItemCount).toBe(events[1].data.options[0].basketItemCount);
    // the fewest missing items of any store, as the list orders partial stores
    expect(first.missingItems.length).toBe(Math.min(...events[1].data.options.map((o: any) => o.missingItems.length)));
  });
});

describe('storesToDetail (Phase 11 Layer 3, section 3): ranking the detailed stores only gives the same list as ranking every store', () => {
  it('holds for seeded random sets of priced stores, every mode', () => {
    for (let seed = 0; seed < 400; seed++) {
      const n = 1 + Math.floor(unit(`n${seed}`) * 60);
      const opts = Array.from({ length: n }, (_, k) => {
        const u = unit(`${seed}:${k}`);
        const complete = unit(`c${seed}:${k}`) > 0.3;
        return {
          id: k,
          items: [],
          store: { id: String(k), chainId: 'c', chainName: 'רשת', name: `סניף ${k}`, locationPrecision: unit(`l${seed}:${k}`) < 0.15 ? 'city' : 'exact' },
          finalTotal: Math.round((50 + u * 100) * 100) / 100,
          distanceKm: Math.round(unit(`d${seed}:${k}`) * 100) / 10,
          score: Math.round(unit(`s${seed}:${k}`) * 1000) / 1000,
          complete,
          missingItems: Array.from({ length: complete ? 0 : 1 + Math.floor(u * 3) }, (_, m) => ({ productId: `p${m}`, nameHe: `מוצר ${m}` })),
        };
      });
      for (const mode of ['cheapest', 'nearest', 'balanced'] as const) {
        const topN = 1 + (seed % 5);
        const all = rankOptions(structuredClone(opts) as any, topN, mode);
        // the fast path details the chosen stores in their original order
        const chosen = storesToDetail(opts as any, topN, mode);
        const some = rankOptions(structuredClone(opts.filter((o) => chosen.has(o as any))) as any, topN, mode);
        expect(some, `seed ${seed} ${mode}`).toEqual(all);
      }
    }
  });
});
