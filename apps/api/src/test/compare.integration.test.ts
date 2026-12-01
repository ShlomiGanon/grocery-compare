import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompareResponseSchema, type CompareResponse } from '@grocery/shared';
import { createTestContext } from './context';

const TLV = { lat: 32.0809, lng: 34.7806 };

async function setup(opts: { failChains?: string[]; env?: Record<string, string> } = {}) {
  const ctx = await createTestContext(opts);
  return { app: ctx.app, provider: ctx.provider, close: ctx.close };
}

async function pid(app: FastifyInstance, q: string): Promise<string> {
  const res = await app.inject({ url: `/v1/products/search?q=${encodeURIComponent(q)}` });
  return res.json().items[0].id;
}

const post = (app: FastifyInstance, body: unknown) => app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: body as object });

describe('POST /v1/baskets/compare (MockPriceProvider)', () => {
  let app: FastifyInstance;
  let close: () => Promise<void>;
  let ids: Record<string, string>;
  beforeAll(async () => {
    ({ app, close } = await setup());
    ids = {
      milk: await pid(app, 'חלב 3%'),
      cottage: await pid(app, "קוטג'"),
      yogurt: await pid(app, 'יוגורט'),
      cream: await pid(app, 'שמנת'),
      soap: await pid(app, 'נוזל כלים'),
      powder: await pid(app, 'אבקת כביסה'),
      tomato: await pid(app, 'עגבניות'),
      bamba: await pid(app, 'במבה'),
    };
  });
  afterAll(() => close());

  const basket = () => [
    { productId: ids.milk, qty: 2 }, { productId: ids.cottage, qty: 1 }, { productId: ids.yogurt, qty: 1 },
    { productId: ids.cream, qty: 1 }, { productId: ids.soap, qty: 2 }, { productId: ids.powder, qty: 1 },
    { productId: ids.tomato, qty: 1.5 }, { productId: ids.bamba, qty: 2 },
  ];

  it('searches by Hebrew name and by barcode', async () => {
    const byName = await app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('חלב') });
    expect(byName.json().items.length).toBeGreaterThan(0);
    const byCode = await app.inject({ url: '/v1/products/search?q=7290000100011' }); // exact barcode
    expect(byCode.json().items[0].gtin).toBe('7290000100011');
    expect(byCode.json().items[0].id).toMatch(/^prd_[0-9a-f]{16}$/);
  });

  it('returns ranked single-store options with full breakdown', async () => {
    const res = await post(app, { items: basket(), location: TLV, radiusKm: 5, topN: 4, preferences: { rankingMode: 'balanced' } });
    expect(res.statusCode).toBe(200);
    const body: CompareResponse = res.json();
    expect(CompareResponseSchema.safeParse(body).success).toBe(true);
    const fullOpts = body.options.filter((o) => o.complete);
    expect(fullOpts.length).toBeGreaterThan(1);
    // topN applies to each group: at most 4 full-basket stores, then at most 4 with missing items
    expect(fullOpts.length).toBeLessThanOrEqual(4);
    expect(body.options.length - fullOpts.length).toBeLessThanOrEqual(4);
    expect(body.meta.rankingMode).toBe('balanced');
    body.options.forEach((o, i) => {
      expect(o.rank).toBe(i + 1);
      expect(o).not.toHaveProperty('type');
      expect(o).not.toHaveProperty('split');
      expect(o.store.id).toBeTruthy();
      expect(o.distanceKm).toBeLessThanOrEqual(5);
      expect(o.scoreBreakdown.finalTotal + o.scoreBreakdown.distanceCost + o.scoreBreakdown.reliabilityPenalty).toBeCloseTo(o.score, 1);
      expect(o.finalTotal).toBeCloseTo(o.subtotal - o.savings, 2);
      expect(o.explanation.length).toBeGreaterThan(0);
      o.items.forEach((it) => expect(new Date(it.priceUpdatedAt).toString()).not.toBe('Invalid Date'));
      // balanced: score order within each group, and the full-basket group first
      if (i > 0 && body.options[i - 1].complete === o.complete) expect(o.score).toBeGreaterThanOrEqual(body.options[i - 1].score);
      if (i > 0) expect(body.options[i - 1].complete || !o.complete).toBe(true);
    });
    expect(body.meta.currency).toBe('ILS');
    expect(body.meta.vatIncluded).toBe(true);
  });

  it('applies club-only promos only for members', async () => {
    const base = { items: basket(), location: TLV, radiusKm: 10, topN: 20 };
    const non: CompareResponse = (await post(app, base)).json();
    const mem: CompareResponse = (await post(app, { ...base, preferences: { clubs: ['shufersal_club'], distanceWeight: 0.5 } })).json();
    const shuf = (r: CompareResponse) => r.options.filter((o) => o.store.chainId === 'shufersal');
    expect(shuf(non).length).toBeGreaterThan(0);
    expect(shuf(non).every((o) => o.clubSavings === 0)).toBe(true);
    const withClub = shuf(mem).filter((o) => o.items.some((i) => i.productId === ids.soap || i.productId === ids.powder));
    expect(withClub.some((o) => o.clubSavings > 0)).toBe(true);
    // other chains' club promos are not applied for a Shufersal member
    expect(mem.options.filter((o) => o.store.chainId === 'victory').every((o) => o.clubSavings === 0)).toBe(true);
  });

  it('distance weight changes the ranking trade-off', async () => {
    const base = { items: basket(), location: TLV, radiusKm: 20, topN: 20 };
    const price: CompareResponse = (await post(app, { ...base, preferences: { rankingMode: 'balanced', distanceWeight: 0 } })).json();
    const dist: CompareResponse = (await post(app, { ...base, preferences: { rankingMode: 'balanced', distanceWeight: 1 } })).json();
    const cheapest = price.options.filter((o) => o.complete).sort((a, b) => a.finalTotal - b.finalTotal)[0];
    expect(price.options[0].finalTotal).toBeCloseTo(cheapest.finalTotal, 2);
    expect(dist.options[0].distanceKm).toBeLessThanOrEqual(price.options[0].distanceKm + 1e-9);
  });

  it('ranking modes: the request picks the order, the response echoes it; full baskets always first; cheapest is the default', async () => {
    const base = { items: basket(), location: TLV, radiusKm: 20, topN: 20 };
    const ask = async (rankingMode?: string): Promise<CompareResponse> => (await post(app, { ...base, ...(rankingMode ? { preferences: { rankingMode } } : {}) })).json();
    const def = await ask();
    expect(def.meta.rankingMode).toBe('cheapest');
    const key = { cheapest: (o: any) => [o.finalTotal, o.distanceKm], nearest: (o: any) => [o.distanceKm, o.finalTotal], balanced: (o: any) => [o.score, o.finalTotal] } as const;
    for (const mode of ['cheapest', 'nearest', 'balanced'] as const) {
      const r = mode === 'cheapest' ? def : await ask(mode);
      expect(r.meta.rankingMode).toBe(mode);
      const full = r.options.filter((o) => o.complete);
      expect(r.options.slice(0, full.length)).toEqual(full); // the full-basket group comes first
      for (let i = 1; i < full.length; i++) {
        const [a1, a2] = key[mode](full[i - 1]);
        const [b1, b2] = key[mode](full[i]);
        expect(a1 < b1 || (a1 === b1 && a2 <= b2)).toBe(true);
      }
      for (const o of r.options) expect(o.comparisonLine).toMatch(/מהזול ביותר|הזול ביותר|הסכום החלקי הנמוך ביותר/);
    }
    // the same request twice gives the same order (deterministic)
    expect((await ask('nearest')).options.map((o) => o.store.id)).toEqual((await ask('nearest')).options.map((o) => o.store.id));
    expect((await post(app, { ...base, preferences: { rankingMode: 'fastest' } })).statusCode).toBe(400);
  });

  it('round-trip distance is used in the distance cost', async () => {
    const r: CompareResponse = (await post(app, { items: basket(), location: TLV, radiusKm: 5, topN: 3 })).json();
    const o = r.options[0];
    expect(o.scoreBreakdown.roundTripKm).toBeCloseTo(o.distanceKm * 2, 1);
  });

  it('flags stale prices (osher_ad publishes slowly in the mock)', async () => {
    const r: CompareResponse = (await post(app, { items: basket(), location: TLV, radiusKm: 30, topN: 20 })).json();
    const osher = r.options.filter((o) => o.store.chainId === 'osher_ad');
    expect(osher.length).toBeGreaterThan(0);
    expect(osher.some((o) => o.staleItemCount > 0)).toBe(true);
    expect(r.options.filter((o) => o.store.chainId === 'rami_levy').every((o) => o.staleItemCount === 0)).toBe(true);
  });

  it('reports unknown products instead of failing', async () => {
    const r: CompareResponse = (await post(app, { items: [{ productId: ids.milk, qty: 1 }, { productId: 'gtin:999', qty: 1 }], location: TLV })).json();
    expect(r.meta.unknownProductIds).toEqual(['gtin:999']);
    expect(r.options.length).toBeGreaterThan(0);
  });

  it('returns a graceful empty result when no store is in range', async () => {
    const res = await post(app, { items: basket(), location: { lat: 33.5, lng: 33.0 }, radiusKm: 5 });
    expect(res.statusCode).toBe(200);
    expect(res.json().options).toEqual([]);
    expect(res.json().meta.noStoresInRange).toBe(true);
  });

  it('validates input with shared zod schemas', async () => {
    const empty = await post(app, { items: [], location: TLV });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('VALIDATION_ERROR');
    expect((await post(app, { items: basket(), location: { lat: 200, lng: 0 } })).statusCode).toBe(400);
    expect((await post(app, { items: [{ productId: ids.milk, qty: -1 }], location: TLV })).statusCode).toBe(400);
  });
});

describe('partial failures', () => {
  it('one failing chain does not break the comparison', async () => {
    const { app, close } = await setup({ failChains: ['rami_levy', 'shufersal'] });
    const milk = await pid(app, 'חלב 3%');
    const res = await post(app, { items: [{ productId: milk, qty: 2 }], location: TLV, radiusKm: 15, topN: 20 });
    expect(res.statusCode).toBe(200);
    const body: CompareResponse = res.json();
    expect(body.meta.failedChains.map((f) => f.chainId).sort()).toEqual(['rami_levy', 'shufersal']);
    expect(body.options.length).toBeGreaterThan(0);
    expect(body.options.some((o) => ['rami_levy', 'shufersal'].includes(o.store.chainId))).toBe(false);
    await close();
  });
});

describe('full basket only', () => {
  it('every full-basket option carries every basket item; stores lacking an item come after them, marked, and are counted', async () => {
    const { app, close } = await setup();
    // a basket of many staples: the mock drops ~6% of items per store, so some stores lack at least one
    const names = ['חלב 3%', 'חלב 1%', 'יוגורט', "קוטג'", 'שמנת', 'אורז', 'פסטה', 'קמח', 'סוכר', 'קולה', 'מיץ', 'חמאה'];
    const items = await Promise.all(names.map(async (n) => ({ productId: await pid(app, n), qty: 1 })));
    const body: CompareResponse = (await post(app, { items, location: TLV, radiusKm: 30, topN: 20 })).json();
    const fullOpts = body.options.filter((o) => o.complete);
    const partial = body.options.filter((o) => !o.complete);
    expect(fullOpts.length).toBeGreaterThan(0);
    for (const o of fullOpts) {
      expect(o).not.toHaveProperty('missing');
      expect(o.missingItems).toEqual([]);
      expect(new Set(o.items.map((i) => i.productId))).toEqual(new Set(items.map((i) => i.productId))); // the whole basket, nothing substituted
    }
    // stores with missing items: after every full-basket store, priced on what they carry, nothing substituted
    expect(partial.length).toBeGreaterThan(0);
    expect(body.options.slice(0, fullOpts.length).every((o) => o.complete)).toBe(true);
    for (const o of partial) {
      expect(o.basketItemCount).toBe(items.length);
      expect(o.items.length + o.missingItems.length).toBe(items.length);
      expect(o.items.some((i) => o.missingItems.some((m) => m.productId === i.productId))).toBe(false);
    }
    expect(body.meta.fullBasket.completeStores).toBe(fullOpts.length);
    expect(body.meta.fullBasket.excludedIncomplete).toBeGreaterThan(0);
    expect(body.meta.fullBasket.checkedStores).toBe(body.meta.fullBasket.completeStores + body.meta.fullBasket.excludedIncomplete);
    expect(body.meta.fullBasket.blockers.length).toBeGreaterThan(0);
    await close();
  });
});

describe('auth, baskets and preferences', () => {
  it('anonymous session → save basket → list; protected without token; register upgrades the same user', async () => {
    const { app, close } = await setup();
    expect((await app.inject({ url: '/v1/baskets' })).statusCode).toBe(401);

    const anon = (await app.inject({ method: 'POST', url: '/v1/auth/anonymous' })).json();
    const h = { authorization: `Bearer ${anon.token}` };
    expect(anon.user.isAnonymous).toBe(true);

    const created = await app.inject({ method: 'POST', url: '/v1/baskets', headers: h, payload: { name: 'שבועי', items: [{ productId: 'gtin:1', qty: 2, nameHe: 'חלב' }] } });
    expect(created.statusCode).toBe(201);
    expect((await app.inject({ url: '/v1/baskets', headers: h })).json().items).toHaveLength(1);

    const reg = await app.inject({ method: 'POST', url: '/v1/auth/register', headers: h, payload: { email: 'a@b.co', password: 'password123' } });
    expect(reg.statusCode).toBe(200);
    expect(reg.json().user.id).toBe(anon.user.id);
    expect(reg.json().user.isAnonymous).toBe(false);

    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.co', password: 'password123' } });
    const h2 = { authorization: `Bearer ${login.json().token}` };
    expect((await app.inject({ url: '/v1/baskets', headers: h2 })).json().items).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'a@b.co', password: 'wrongpass1' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email: 'a@b.co', password: 'password123' } })).statusCode).toBe(409);

    const put = await app.inject({ method: 'PUT', url: '/v1/me/preferences', headers: h2, payload: { clubs: ['mega_club'], distanceWeight: 0.2, radiusKm: 7 } });
    expect(put.json().radiusKm).toBe(7);
    expect((await app.inject({ url: '/v1/me/preferences', headers: h2 })).json().clubs).toEqual(['mega_club']);
    await close();
  });

  it('serves an OpenAPI document', async () => {
    const { app, close } = await setup();
    const doc = (await app.inject({ url: '/docs/json' })).json();
    expect(doc.openapi).toMatch(/^3/);
    expect(doc.paths['/v1/baskets/compare'].post).toBeTruthy();
    await close();
  });
});
