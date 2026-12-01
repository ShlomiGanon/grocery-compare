import { describe, expect, it } from 'vitest';
import { CompareResponseSchema, SettingsResponseSchema } from '@grocery/shared';
import { createTestContext } from './context';

const TLV = { lat: 32.0809, lng: 34.7806 };

describe('GET /v1/settings: defaults and allowed ranges come from the environment', () => {
  it('reflects the configured values (changing .env changes what the UI offers)', async () => {
    const ctx = await createTestContext({ empty: true, env: { PRICEIL_MAX_BORROWED_PRICE_RATIO: '4', PRICEIL_MIN_BORROWED_PRICE_RATIO: '2', PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT: '8', MAX_UNLOCATED_STORES: '5', SHOW_PARTIAL_STORES: 'false' } });
    const res = await ctx.app.inject({ url: '/v1/settings' });
    expect(res.statusCode).toBe(200);
    expect(SettingsResponseSchema.parse(res.json())).toEqual({ borrowedPriceRatio: { default: 4, min: 2, max: 8 }, unlocatedStores: { maxPerComparison: 5 }, compare: { budgetMs: 15000, streaming: false, showPartialStores: false, rankingModes: ['cheapest', 'nearest', 'balanced'], defaultRankingMode: 'cheapest' } });
    await ctx.close();
  });
});

describe('saved preferences: the new settings persist and are range-checked', () => {
  it('includeUnlocated and borrowedPriceRatio round-trip; a ratio outside the configured range is rejected', async () => {
    const ctx = await createTestContext({ empty: true });
    const token = (await ctx.app.inject({ method: 'POST', url: '/v1/auth/anonymous' })).json().token;
    const h = { authorization: `Bearer ${token}` };
    const ok = await ctx.app.inject({ method: 'PUT', url: '/v1/me/preferences', headers: h, payload: { includeUnlocated: true, borrowedPriceRatio: 4.5 } });
    expect(ok.statusCode).toBe(200);
    expect((await ctx.app.inject({ url: '/v1/me/preferences', headers: h })).json()).toMatchObject({ includeUnlocated: true, borrowedPriceRatio: 4.5 });
    const bad = await ctx.app.inject({ method: 'PUT', url: '/v1/me/preferences', headers: h, payload: { borrowedPriceRatio: 11 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'borrowedPriceRatio must be between 1.5 and 10' });
    await ctx.close();
  });
});

describe('a store with no known location, on the demo (per-chain) price path', () => {
  it('is kept in the database with NULL coordinates, is never in a radius search, and is compared only on request', async () => {
    const ctx = await createTestContext();
    await ctx.stores.upsertStores([], [{ id: 'nowhere-1', chainId: 'shufersal', name: 'שופרסל בלי כתובת', address: '', city: '', lat: null, lng: null, precision: 'unknown' }]);
    expect((await ctx.stores.near(TLV.lat, TLV.lng, 50, 1000)).some((s) => s.id === 'nowhere-1')).toBe(false);
    const search = (await ctx.app.inject({ url: `/v1/products/search?q=${encodeURIComponent('חלב')}` })).json().items[0];
    const ask = (includeUnlocated: boolean) =>
      ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: search.id, qty: 1 }], location: TLV, radiusKm: 5, preferences: { includeUnlocated } } });
    const off = (await ask(false)).json();
    const on = (await ask(true)).json();
    CompareResponseSchema.parse(on);
    expect(off.unlocatedOptions).toEqual([]);
    expect(on.options.map((o: any) => o.store.id)).toEqual(off.options.map((o: any) => o.store.id)); // the main ranking does not change
    expect(on.meta.unlocatedStores).toMatchObject({ requested: true, candidates: 1, checked: 1 });
    expect(on.unlocatedOptions.length).toBe(on.meta.unlocatedStores.complete);
    for (const o of on.unlocatedOptions) expect(o).toMatchObject({ distanceKm: null, store: { id: 'nowhere-1', location: null, locationPrecision: 'unknown' } });
    await ctx.close();
  });
});

describe('the database never holds a half-located store', () => {
  it('CHECK constraints: lat and lng are NULL together, and exactly when the precision is unknown', async () => {
    const ctx = await createTestContext({ empty: true });
    await ctx.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], []);
    const insert = (lat: number | null, lng: number | null, precision: string) =>
      ctx.handle.raw.prepare('INSERT INTO stores (id, chain_id, name, lat, lng, loc_precision) VALUES (?, ?, ?, ?, ?, ?)').run(`s${Math.random()}`, 'c', 'x', lat, lng, precision);
    expect(() => insert(null, null, 'unknown')).not.toThrow();
    expect(() => insert(32, null, 'city')).toThrow(/CHECK/);
    expect(() => insert(null, null, 'city')).toThrow(/CHECK/);
    expect(() => insert(32, 34.8, 'unknown')).toThrow(/CHECK/);
    await ctx.close();
  });
});
