import { describe, expect, it } from 'vitest';
import { CompareMetaSchema, CompareOptionSchema, validateCompareResponse } from '@grocery/shared';
import { envelope } from '../providers/priceil/fake-priceil';
import { appFor, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';
import { createTestContext } from './context';

/**
 * Every compare response, in EVERY path, must carry the full meta object (all fields present, empty arrays rather than missing
 * fields) and complete options/items. A client rendering `meta.notFoundNearby.length` must never meet undefined.
 */
const TLV = { lat: 32.0809, lng: 34.7806 };
const META_KEYS = Object.keys(CompareMetaSchema.shape).sort();
const OPTION_KEYS = Object.keys(CompareOptionSchema.shape).sort();

function expectFull(res: { statusCode: number; json(): any }) {
  expect(res.statusCode).toBe(200);
  const body = res.json();
  // strict: all keys really present in the JSON (the schema alone would accept a response padded with defaults)
  expect(Object.keys(body.meta).sort()).toEqual(expect.arrayContaining(META_KEYS));
  for (const k of ['notFoundNearby', 'unknownProductIds', 'failedChains']) expect(Array.isArray(body.meta[k]), `meta.${k} is an array`).toBe(true);
  expect(Array.isArray(body.meta.fullBasket.blockers)).toBe(true);
  expect(body.meta.sourceCalls).toEqual(expect.objectContaining({ compare: expect.any(Number), totals: expect.any(Number), productDetails: expect.any(Number), networkRequests: expect.any(Number) }));
  for (const o of body.options) expect(Object.keys(o).sort()).toEqual(expect.arrayContaining(OPTION_KEYS));
  const check = validateCompareResponse(body);
  expect(check, JSON.stringify((check as any).problems)).toMatchObject({ ok: true });
  return body;
}

describe('compare response shape: mock provider', () => {
  it('normal result', async () => {
    const ctx = await createTestContext();
    const p = (await ctx.registry.search('חלב', 1))[0];
    const body = expectFull(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: TLV, radiusKm: 30 } }));
    expect(body.options.length).toBeGreaterThan(0);
    expect(body.meta.provider).toBe('mock');
    await ctx.close();
  });

  it('no stores in range', async () => {
    const ctx = await createTestContext();
    const p = (await ctx.registry.search('חלב', 1))[0];
    const body = expectFull(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: { lat: 0.5, lng: 0.5 }, radiusKm: 1 } }));
    expect(body).toMatchObject({ options: [], meta: { noStoresInRange: true, candidateStores: 0, notFoundNearby: [] } });
    await ctx.close();
  });

  it('only unknown products in the basket', async () => {
    const ctx = await createTestContext();
    const body = expectFull(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: 'prd_does_not_exist', qty: 1 }], location: TLV, radiusKm: 30 } }));
    expect(body.options).toEqual([]);
    expect(body.meta.unknownProductIds).toEqual(['prd_does_not_exist']);
    await ctx.close();
  });

  it('stores still loading and a chain that fails (partial failure)', async () => {
    const loading = await createTestContext({ empty: true, storeSync: { status: () => ({ ready: false, storeCount: 0, geocoding: null }), prioritize: () => {} } });
    expect(expectFull(await loading.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: 'x', qty: 1 }], location: TLV, radiusKm: 5 } })).meta.storesLoading).toBe(true);
    await loading.close();
    const partial = await createTestContext({ failChains: ['rami_levy'] });
    const p = (await partial.registry.search('חלב', 1))[0];
    const body = expectFull(await partial.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: TLV, radiusKm: 30 } }));
    expect(body.meta.failedChains.map((f: any) => f.chainId)).toEqual(['rami_levy']);
    await partial.close();
  });

  it('a repeated identical request (price cache hit) has the same full shape', async () => {
    const ctx = await createTestContext();
    const p = (await ctx.registry.search('חלב', 1))[0];
    const payload = { items: [{ productId: p.id, qty: 1 }], location: TLV, radiusKm: 30 };
    const a = expectFull(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload }));
    const b = expectFull(await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload }));
    expect(Object.keys(b.meta).sort()).toEqual(Object.keys(a.meta).sort());
    expect(b.options.map((o: any) => o.store.id)).toEqual(a.options.map((o: any) => o.store.id));
    await ctx.close();
  });
});

const GROUPS: Record<number, string> = { 101: 'שמן קנולה', 102: 'סוכר לבן' };
const cfgHandlers = (stores: Record<number, number[]>) => [
  (c: any) => {
    if (c.path !== '/products/groups') return undefined;
    const hit = Object.entries(GROUPS).find(([, n]) => c.query.q.includes(n.split(' ')[0]));
    return { json: envelope({ bestMatch: null, allOthers: hit ? [{ id: Number(hit[0]), name: hit[1], products: [{ itemCode: `729000${hit[0]}001`, itemName: hit[1] }] }] : [], total: 1, page: 1, limit: 40 }) };
  },
  (c: any) => (c.path === '/basket/compare' ? { json: envelope(Object.entries(stores).map(([id, have]) => ({ storeId: Number(id), storeName: 'x', chain: '', city: null, address: null, total: 10, found: have.length, missing: Object.keys(GROUPS).map(Number).filter((g) => !have.includes(g)).map((g) => `group:${g}`) }))) } : undefined),
  (c: any) => {
    if (c.path !== '/basket/total') return undefined;
    const have = stores[c.body.storeId] ?? [];
    const items = (c.body.groupIds as number[]).map((g) => (have.includes(g) ? { name: GROUPS[g], itemCode: `729000${g}001`, price: 10, fallback: null } : { name: GROUPS[g], itemCode: '', price: null, fallback: null }));
    return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 10, found: have.length, missing: (c.body.groupIds as number[]).filter((g) => !have.includes(g)).map((g) => `group:${g}`), items }) };
  },
];

async function priceilCompare(stores: Record<number, number[]>, opts: { fail?: boolean; env?: Record<string, string>; delayTotal?: Record<number, number>; delayCompare?: number; before?: NonNullable<Parameters<typeof setup>[0]>['handlers'] } = {}) {
  // optional late answers: per-store /basket/total delays and a /basket/compare delay (ms)
  const delayed = cfgHandlers(stores).map((h) => (c: any) => {
    const r = h(c);
    if (!r) return r;
    if (c.path === '/basket/total' && opts.delayTotal?.[c.body.storeId]) return { ...r, delayMs: opts.delayTotal[c.body.storeId] };
    if (c.path === '/basket/compare' && opts.delayCompare) return { ...r, delayMs: opts.delayCompare };
    return r;
  });
  const s = setup({
    env: opts.env,
    handlers: [...(opts.before ?? []), ...(opts.fail ? [(c: any) => (c.path === '/basket/compare' ? { status: 503, json: { success: false, statusCode: 503, message: 'down', timestamp: 'x' } } : undefined)] : []), ...delayed],
  });
  await s.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], Object.keys(stores).map((id, i) => ({ id, chainId: 'c', name: `s${id}`, address: 'x', city: 'פתח תקוה', lat: PT.lat + (i + 1) / 111.2, lng: PT.lng, precision: 'address' as const })));
  const app = await appFor(s);
  const oil = await searchProduct(app, 'שמן', GROUPS[101]);
  const sugar = await searchProduct(app, 'סוכר', GROUPS[102]);
  const req = () => app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: oil.id, qty: 1 }, { productId: sugar.id, qty: 1 }], location: PT, radiusKm: 10 } });
  return { s, app, req };
}

describe('compare response shape: PriceIL provider', () => {
  it('normal result', async () => {
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] });
    const body = expectFull(await req());
    expect(body.options).toHaveLength(2);
    expect(body.meta.provider).toBe('priceil');
    await app.close();
  });

  it('no store carries the whole basket: no full-basket option, the partial stores are listed and marked', async () => {
    const { app, req } = await priceilCompare({ 1: [101], 2: [102] });
    const body = expectFull(await req());
    expect(body.options.filter((o: any) => o.complete)).toEqual([]);
    expect(body.options.map((o: any) => [o.complete, o.missingItems.length, o.basketItemCount])).toEqual([[false, 1, 2], [false, 1, 2]]);
    expect(body.meta.fullBasket).toMatchObject({ completeStores: 0, checkedStores: 2 });
    expect(body.meta.fullBasket.blockers).toHaveLength(2);
    expect(body.meta.notFoundNearby).toEqual([]);
    await app.close();
  });

  it('SHOW_PARTIAL_STORES=false: only full-basket stores are listed (no options when none has the whole basket)', async () => {
    const { app, req } = await priceilCompare({ 1: [101], 2: [102] }, { env: { SHOW_PARTIAL_STORES: 'false' } });
    const body = expectFull(await req());
    expect(body.options).toEqual([]);
    expect(body.meta.partialStoresShown).toBe(false);
    expect(body.meta.fullBasket).toMatchObject({ completeStores: 0, checkedStores: 2, excludedIncomplete: 2 });
    expect((await app.inject({ url: '/v1/settings' })).json().compare.showPartialStores).toBe(false);
    await app.close();
  });

  it('items not found nearby', async () => {
    const { app, req } = await priceilCompare({ 1: [101], 2: [101] });
    const body = expectFull(await req());
    expect(body.meta.notFoundNearby.map((n: any) => n.nameHe)).toEqual([GROUPS[102]]);
    expect(body.options).toHaveLength(2);
    await app.close();
  });

  it('everything not found nearby (no options, notFoundNearby lists all)', async () => {
    const { app, req } = await priceilCompare({ 1: [], 2: [] });
    const body = expectFull(await req());
    expect(body.options).toEqual([]);
    expect(body.meta.notFoundNearby).toHaveLength(2);
    await app.close();
  });

  it('a failing nationwide /basket/compare is only a missing ordering hint: the stores are still priced', async () => {
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] }, { fail: true });
    const body = expectFull(await req());
    expect(body.options).toHaveLength(2);
    expect(body.partial).toBe(false);
    await app.close();
  });

  it('provider failure (no store answers, for good) is an error response (never a half-built compare response)', async () => {
    const gone = (c: any) => (c.path === '/basket/total' ? { status: 404, json: { success: false, statusCode: 404, message: 'Store not found', timestamp: 'x' } } : undefined);
    const { app, req } = await priceilCompare({ 1: [101, 102] }, { fail: true, before: [gone] });
    const res = await req();
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'The price source is unavailable' } });
    expect(res.json()).not.toHaveProperty('meta');
    expect(validateCompareResponse(res.json())).toMatchObject({ ok: false });
    await app.close();
  });

  it('a cache hit (identical request again) has the same full shape and makes no new source calls', async () => {
    const { s, app, req } = await priceilCompare({ 1: [101, 102], 2: [101] });
    const a = expectFull(await req());
    const before = s.fake.calls.length;
    const b = expectFull(await req());
    expect(s.fake.calls.length).toBe(before);
    expect(Object.keys(b.meta).sort()).toEqual(Object.keys(a.meta).sort());
    expect(b.meta.fullBasket).toEqual(a.meta.fullBasket);
    await app.close();
  });
});

describe('compare time budget: partial results instead of an endless wait', () => {
  const BUDGET = { COMPARE_BUDGET_MS: '1000' };

  it('a complete answer says partial: false with no pending stores', async () => {
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] }, { env: BUDGET });
    const body = expectFull(await req());
    expect(body).toMatchObject({ partial: false, pending: [] });
    await app.close();
  });

  it('a store that answers after the budget is pending; the stores that answered are ranked; the late answer fills the cache', async () => {
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] }, { env: BUDGET, delayTotal: { 2: 1500 } });
    const t = performance.now();
    const body = expectFull(await req());
    expect(performance.now() - t).toBeLessThan(1400);
    expect(body.partial).toBe(true);
    expect(body.pending).toEqual(['2']);
    expect(body.options.map((o: any) => o.store.id)).toEqual(['1']);
    expect(body.meta.notFoundNearby).toEqual([]);
    await new Promise((r) => setTimeout(r, 700)); // the late breakdown arrives and is cached
    const again = expectFull(await req());
    expect(again).toMatchObject({ partial: false, pending: [] });
    expect(again.options.map((o: any) => o.store.id).sort()).toEqual(['1', '2']);
    await app.close();
  });

  it('when even the nationwide comparison is late: no options, partial, and nothing is called "not found"', async () => {
    const { app, req } = await priceilCompare({ 1: [101, 102] }, { env: BUDGET, delayCompare: 1500 });
    const body = expectFull(await req());
    expect(body).toMatchObject({ partial: true, options: [] });
    expect(body.meta.notFoundNearby).toEqual([]);
    expect(body.meta.fullBasket.blockers).toEqual([]);
    await app.close();
  });

  // the budget is a ceiling, not the normal response time: answer as soon as every store answered, failed once, or is on the skip list
  const DOWN = { status: 503, json: { success: false, statusCode: 503, message: 'down', timestamp: 'x' } };
  const LONG = { COMPARE_BUDGET_MS: '15000' };

  it('responds as soon as every store resolved: one answers, one fails once (pending, retried in the background), long before the budget', async () => {
    const failStore2 = (c: any) => (c.path === '/basket/total' && c.body.storeId === 2 ? DOWN : undefined);
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102], 3: [101, 102] }, { env: LONG, delayTotal: { 3: 300 }, before: [failStore2] });
    const t = performance.now();
    const body = expectFull(await req());
    const ms = performance.now() - t;
    expect(ms).toBeGreaterThanOrEqual(250); // waited for the slow store that answers...
    expect(ms).toBeLessThan(2000); // ...but not for the budget, nor for the failing store's retries
    expect(body).toMatchObject({ partial: true, pending: ['2'] });
    expect(body.options.map((o: any) => o.store.id).sort()).toEqual(['1', '3']);
    await app.close();
  });

  it('a store on the skip list (every retry failed) does not hold up the next comparison and is not pending', async () => {
    const failStore2 = (c: any) => (c.path === '/basket/total' && c.body.storeId === 2 ? DOWN : undefined);
    const { s, app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] }, { env: LONG, before: [failStore2] });
    expectFull(await req());
    await new Promise((r) => setTimeout(r, 50)); // the background retries of store 2 fail: it goes on the 60 s skip list
    const t = performance.now();
    const again = expectFull(await req());
    expect(performance.now() - t).toBeLessThan(500);
    expect(again).toMatchObject({ partial: false, pending: [] });
    expect(again.options.map((o: any) => o.store.id)).toEqual(['1']);
    expect(s.logs.some((l) => l.obj.cache === 'recent-failure')).toBe(true);
    await app.close();
  });

  it('a store still being retried in the background from an earlier comparison makes the next one pending, not slower', async () => {
    let store2Calls = 0;
    // store 2: the first attempt fails, the retry hangs for 3 s (then succeeds)
    const flaky = (c: any) => {
      if (c.path !== '/basket/total' || c.body.storeId !== 2) return undefined;
      return ++store2Calls === 1 ? DOWN : undefined;
    };
    const { app, req } = await priceilCompare({ 1: [101, 102], 2: [101, 102] }, { env: LONG, before: [flaky], delayTotal: { 2: 3000 } });
    const first = expectFull(await req());
    expect(first).toMatchObject({ partial: true, pending: ['2'] });
    const t = performance.now();
    const second = expectFull(await req()); // store 2's retry is still running
    expect(performance.now() - t).toBeLessThan(500);
    expect(second).toMatchObject({ partial: true, pending: ['2'] });
    expect(store2Calls).toBe(2); // the second comparison joined the running retry instead of asking again
    await app.close();
  });

  it('the budget is published in GET /v1/settings for clients to size their timeout', async () => {
    const { app } = await priceilCompare({ 1: [101, 102] }, { env: BUDGET });
    expect((await app.inject({ url: '/v1/settings' })).json().compare).toMatchObject({ budgetMs: 1000, streaming: true }); // PriceIL: prices are fetched live
    await app.close();
  });
});

describe('validateCompareResponse is strict', () => {
  const base = async () => {
    const ctx = await createTestContext();
    const p = (await ctx.registry.search('חלב', 1))[0];
    const body = (await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: TLV, radiusKm: 30 } })).json();
    await ctx.close();
    return body;
  };
  it('rejects a response with a meta field missing even though the schema has a default for it', async () => {
    const body = await base();
    delete body.meta.notFoundNearby;
    const r = validateCompareResponse(body);
    expect(r).toMatchObject({ ok: false });
    expect((r as any).problems).toContain('meta.notFoundNearby: missing');
  });
  it('rejects an option or item field missing, wrong types, and non-objects', async () => {
    const body = await base();
    delete body.options[0].items[0].priceSource;
    expect((validateCompareResponse(body) as any).problems).toContain('options.0.items.0.priceSource: missing');
    expect(validateCompareResponse({ options: 'x', meta: {} })).toMatchObject({ ok: false });
    for (const bad of [null, undefined, 5, 'x', [], {}]) expect(validateCompareResponse(bad)).toMatchObject({ ok: false });
  });
  it('rejects a response without the partial / pending fields (produced before the time budget existed)', async () => {
    const body = await base();
    delete body.partial;
    delete body.pending;
    expect((validateCompareResponse(body) as any).problems).toEqual(expect.arrayContaining(['partial: missing', 'pending: missing']));
  });
  it('accepts the output of the real service', async () => {
    expect(validateCompareResponse(await base())).toMatchObject({ ok: true });
  });
  it('rejects a result saved by an older version (the shape that crashed the results page)', () => {
    const stale = { options: [], meta: { generatedAt: 'x', currency: 'ILS', vatIncluded: true, candidateStores: 1, evaluatedStores: 0, noStoresInRange: false, staleAfterHours: 48, failedChains: [], unknownProductIds: [] } };
    const r = validateCompareResponse(stale) as any;
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('meta.notFoundNearby: missing');
    expect(r.problems).toContain('meta.fullBasket: missing');
  });
});
