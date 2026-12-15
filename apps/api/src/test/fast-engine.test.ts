import { describe, expect, it } from 'vitest';
import { CompareRequestSchema } from '@grocery/shared';
import { CompareService } from '../compare/service';
import { PackSizeRepository } from '../prices/pack-sizes';
import { envelope } from '../providers/priceil/fake-priceil';
import { appFor, NOW, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';
import { straightLineDistance } from '../repos/stores';

/**
 * Phase 11 Layer 3, stage A: the fast path asks the price source nothing (R3) and falls back to the classic path, counted, when it
 * passes its deadline or throws (R6). The answers themselves are checked against the classic path by the golden corpus
 * (fast-engine-golden.test.ts).
 */
const GROUPS: Record<number, string> = { 101: 'שמן קנולה', 102: 'סוכר לבן' };
const STORES = ['1', '2', '3', '4'];

function world(env: Record<string, string> = {}, opts: { sourceDown?: () => boolean } = {}) {
  const down = opts.sourceDown ?? (() => false);
  const s = setup({
    env: { FAST_ENGINE: 'on', ...env },
    handlers: [
      (c: any) => {
        if (c.path !== '/products/groups') return undefined;
        const hit = Object.entries(GROUPS).find(([, n]) => c.query.q.includes(n.split(' ')[0]));
        return { json: envelope({ bestMatch: null, allOthers: hit ? [{ id: Number(hit[0]), name: hit[1], products: [{ itemCode: `729000${hit[0]}001`, itemName: hit[1] }] }] : [], total: 1, page: 1, limit: 40 }) };
      },
      (c: any) => {
        if (!c.path.startsWith('/basket/')) return undefined;
        if (down()) throw new Error('PriceIL is down');
        if (c.path === '/basket/compare') return { json: envelope([]) };
        const groups = c.body.groupIds as number[];
        const price = 10 + Number(c.body.storeId);
        return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: price * groups.length, found: groups.length, missing: [], items: groups.map((g) => ({ name: GROUPS[g], itemCode: `729000${g}001`, price, fallback: null })) }) };
      },
    ],
  });
  return s;
}

async function area(env: Record<string, string> = {}, opts: { sourceDown?: () => boolean } = {}) {
  const s = world(env, opts);
  await s.stores.upsertStores(
    STORES.map((id) => ({ id: `c${id}`, nameHe: `רשת ${id}` })),
    STORES.map((id, i) => ({ id, chainId: `c${id}`, name: `s${id}`, address: 'x', city: 'פתח תקוה', lat: PT.lat + (i + 1) / 111.2, lng: PT.lng, precision: 'address' as const })),
  );
  const app = await appFor(s);
  const oil = await searchProduct(app, 'שמן', GROUPS[101]);
  const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
  const payload = { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 2 }], location: PT, radiusKm: 30 };
  const basketCalls = () => s.fake.calls.filter((c) => c.path.startsWith('/basket/')).length;
  /** the background refresh, run by hand: every queued job fetched */
  const refresh = async () => {
    for (const j of await s.prices.cache.takeDue(50, NOW)) {
      await s.prices.fetcher.fetchStore(j.storeId, (await s.prices.fetcher.sourceProducts(await s.registry.getProducts(j.productIds))).priced, { urgency: { level: 2 }, waitFinal: true });
      await s.prices.cache.finish(j, NOW);
    }
  };
  return { s, app, payload, basketCalls, refresh };
}

describe('fast path: local data only (Phase 11 Layer 3, R3)', () => {
  it('a cold area: no source call at all; every store is pending, queued first for the refresh, and the answer is partial', async () => {
    let down = true;
    const { s, app, payload, basketCalls, refresh } = await area({}, { sourceDown: () => down });
    const before = basketCalls();
    const r = (await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload })).json();
    expect(r.meta.engine).toBe('fast');
    expect(r.meta.sourceCalls).toEqual({ compare: 0, totals: 0, productDetails: 0, networkRequests: 0 });
    expect(basketCalls()).toBe(before);
    expect(r).toMatchObject({ partial: true, options: [] });
    expect([...r.pending].sort()).toEqual(STORES);
    const due = await s.prices.cache.takeDue(50, NOW);
    expect(due.map((j) => j.storeId).sort()).toEqual(STORES);
    expect(due.every((j) => j.priority === 0)).toBe(true);
    await s.h.raw.prepare("UPDATE fetch_jobs SET status = 'queued'").run();
    // once the refresh has run, the fast path answers in full, still without a source call
    down = false;
    await refresh();
    const calls = basketCalls();
    const warm = (await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload })).json();
    expect(warm.meta.engine).toBe('fast');
    expect(basketCalls()).toBe(calls);
    expect(warm).toMatchObject({ partial: false, pending: [] });
    expect(warm.options.map((o: any) => [o.store.id, o.finalTotal])).toEqual([['1', 33], ['2', 36], ['3', 39], ['4', 42]]);
    await app.close();
  });

  it('with FAST_ENGINE=off nothing changes: the classic path answers and asks the source', async () => {
    const { app, payload, basketCalls } = await area({ FAST_ENGINE: 'off' });
    const before = basketCalls();
    const r = (await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload })).json();
    expect(r.meta).toMatchObject({ engine: 'classic', snapshotAgeMs: null });
    expect(basketCalls()).toBeGreaterThan(before);
    expect(r.options).toHaveLength(4);
    await app.close();
  });
});

describe('fast path fallbacks (Phase 11 Layer 3, R6)', () => {
  /** the service alone, to read its counters; `prices.cache.read` can be slowed or made to throw once */
  async function service(env: Record<string, string>, read: 'slow' | 'throw-once') {
    const { s, app, payload, refresh } = await area({ FAST_ENGINE: 'off' });
    await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
    await refresh(); // the area is warm: a fast answer would be complete
    await app.close();
    let thrown = false;
    const cache = Object.create(s.prices.cache) as typeof s.prices.cache;
    cache.read = async (...args) => {
      if (read === 'slow') await new Promise((r) => setTimeout(r, 60));
      else if (!thrown) {
        thrown = true;
        throw new Error('snapshot read failed');
      }
      return s.prices.cache.read(...args);
    };
    const env2 = { ...s.env, FAST_ENGINE: 'on' as const, ...env };
    const compare = new CompareService({ data: s.data, stores: s.stores, distance: straightLineDistance, config: env2, now: () => NOW, prices: { cache, fetcher: s.prices.fetcher }, packSizes: new PackSizeRepository(s.h.raw), log: { info: () => {}, warn: () => {} } as any });
    return { compare, req: CompareRequestSchema.parse(payload) };
  }

  it('past the deadline: the classic path answers, and the fallback is counted with its reason', async () => {
    const { compare, req } = await service({ FAST_ENGINE_DEADLINE_MS: 20 } as any, 'slow');
    const r = await compare.compare(req);
    expect(r.meta.engine).toBe('classic');
    expect(r.options).toHaveLength(4);
    expect(compare.fastStats).toEqual({ fast: 0, fallbacks: 1, lastFallbackReason: 'fast path deadline passed' });
  });

  it('the fast path throws: the classic path answers the same request, counted; the next request is fast again', async () => {
    const { compare, req } = await service({}, 'throw-once');
    const first = await compare.compare(req);
    expect(first.meta.engine).toBe('classic');
    expect(first.options).toHaveLength(4);
    expect(compare.fastStats).toEqual({ fast: 0, fallbacks: 1, lastFallbackReason: 'snapshot read failed' });
    const second = await compare.compare(req);
    expect(second.meta.engine).toBe('fast');
    expect(second.options.map((o) => o.finalTotal)).toEqual(first.options.map((o) => o.finalTotal));
    expect(compare.fastStats).toMatchObject({ fast: 1, fallbacks: 1 });
  });
});
