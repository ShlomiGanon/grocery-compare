import { describe, expect, it } from 'vitest';
import { CompareResponseSchema } from '@grocery/shared';
import { envelope } from './fake-priceil';
import { rankGroups } from './priceil-provider';
import { appFor, PT, searchProduct, seedStores, setup } from './priceil-test-helpers';

const g = (id: number, name: string, barcodes: number) => ({ id, name, products: Array.from({ length: barcodes }, (_, i) => ({ itemCode: `${id}${i}`, itemName: name })) });

describe('search ranking prefers wider coverage', () => {
  it('among whole-word matches the group with more barcodes comes first; a whole-word match still beats a substring match', () => {
    const ranked = rankGroups('חלב', [g(1, 'חלב', 1), g(2, 'חלב טרי תנובה 1 ליטר', 6), g(3, 'חלבון שוקולד', 9), g(4, 'חלב סויה', 3)]);
    expect(ranked.map((x) => x.id)).toEqual([2, 4, 1, 3]);
  });
  it('is reflected in the search endpoint (real recorded result: the widest-coverage group leads)', async () => {
    const s = setup();
    const items = await s.provider.searchProducts('ביצים', 3);
    const coverage = items.map((i) => i.extraCodes!.length);
    expect(coverage[0]).toBeGreaterThanOrEqual(coverage[1]);
  });
});

const NAMES = { requested: 'לחם אחיד 500 גרם', matched: 'לחם אחיד 750 גרם' };

/** a PriceIL where store 704 answers with `matchedName` (price, fallback) and store 1844 with a cheap exact match */
function scenario(matchedName: string, price: number, fallback: string | null, env: Record<string, string> = {}) {
  const group = { id: 888, name: NAMES.requested, products: [{ itemCode: '7290000888001', itemName: NAMES.requested, isWeighted: false, groupId: 888 }] };
  return setup({
    env,
    handlers: [
      (c) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
      (c) => (c.path === '/basket/compare' ? { json: envelope([704, 1844].map((id) => ({ storeId: id, storeName: 'x', chain: '', city: null, address: null, total: price, found: 1, missing: [] }))) } : undefined),
      (c) =>
        c.path === '/basket/total'
          ? { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: 'פתח תקוה', address: 'x', total: price, found: 1, missing: [], items: [{ name: matchedName, itemCode: '7290000999999', price: c.body.storeId === 704 ? price : 5, fallback: c.body.storeId === 704 ? fallback : null }] }) }
          : undefined,
    ],
  });
}
async function lineAt704(s: ReturnType<typeof setup>) {
  await seedStores(s);
  const app = await appFor(s);
  const p = await searchProduct(app, 'לחם', NAMES.requested);
  const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 2 }], location: PT, radiusKm: 10 } });
  const options = res.json().options;
  await app.close();
  return options.find((o: any) => o.store.id === '704').items[0];
}

describe('name-matched prices: what the store actually sells, normalized by unit price', () => {
  it('the requested size is parsed from the group name and stored on the product', async () => {
    const s = scenario(NAMES.matched, 9, 'name');
    const app = await appFor(s);
    const p = (await app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('לחם') })).json().items[0];
    expect(p.size).toEqual({ value: 0.5, unit: 'kg' });
    await app.close();
  });

  it('a different pack size is marked and the price is normalized by unit price (500 g requested, 750 g matched at 9 -> 6)', async () => {
    const line = await lineAt704(scenario(NAMES.matched, 9, 'name'));
    expect(line.priceSource).toBe('name');
    expect(line.match).toEqual({ name: NAMES.matched, size: { value: 0.75, unit: 'kg' }, requestedSize: { value: 0.5, unit: 'kg' }, sizeStatus: 'different', listedPrice: 9 });
    expect(line.unitPrice).toBe(6); // the price of 500 g at the matched item's unit price
    expect(line.regularTotal).toBe(12); // qty 2
  });

  it('the same size is shown without normalization; an unknown size is shown as unknown', async () => {
    const same = await lineAt704(scenario('לחם אחיד 500 גרם ארוז', 7, 'name'));
    expect(same.match).toMatchObject({ sizeStatus: 'same', listedPrice: 7 });
    expect(same.unitPrice).toBe(7);
    const unknown = await lineAt704(scenario('לחם אחיד פרוס', 7, 'name'));
    expect(unknown.match).toMatchObject({ name: 'לחם אחיד פרוס', size: null, sizeStatus: 'unknown' });
    expect(unknown.unitPrice).toBe(7);
  });

  it('sizes in different dimensions (grams vs units) are flagged incomparable and the price is left alone', async () => {
    const line = await lineAt704(scenario('לחם אחיד 12 יח', 8, 'name'));
    expect(line.match.sizeStatus).toBe('incomparable');
    expect(line.unitPrice).toBe(8);
  });

  it('exact and chain-borrowed prices carry no match info (same barcode, same product)', async () => {
    expect(await lineAt704(scenario(NAMES.matched, 9, null))).toMatchObject({ priceSource: 'exact', match: null, unitPrice: 9 });
    // the only line is borrowed: lift the borrowed-price cap, this test is about match info
    expect(await lineAt704(scenario(NAMES.matched, 9, 'chain', { PRICEIL_MAX_BORROWED_SHARE: '1' }))).toMatchObject({ priceSource: 'chain', match: null });
  });

  it('normalization changes the ranking: a bigger pack at a lower shelf price is not automatically cheaper', async () => {
    // store 704 sells 750 g at 9 (= 6 per 500 g), store 1844 sells the exact 500 g pack at 5.50: 1844 is cheaper for what was asked
    const group = { id: 888, name: NAMES.requested, products: [{ itemCode: '7290000888001', itemName: NAMES.requested, isWeighted: false }] };
    const s = setup({
      handlers: [
        (c) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
        (c) => (c.path === '/basket/compare' ? { json: envelope([704, 1844].map((id) => ({ storeId: id, storeName: 'x', chain: '', city: null, address: null, total: 9, found: 1, missing: [] }))) } : undefined),
        (c) =>
          c.path === '/basket/total' && ![704, 1844].includes(c.body.storeId)
            ? { status: 404, json: { success: false, statusCode: 404, message: 'no store', timestamp: 'x' } }
            : c.path === '/basket/total'
            ? { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 9, found: 1, missing: [], items: c.body.storeId === 704 ? [{ name: NAMES.matched, itemCode: '7290000999999', price: 9, fallback: 'name' }] : [{ name: NAMES.requested, itemCode: '7290000888001', price: 5.5, fallback: null }] }) }
            : undefined,
      ],
    });
    await seedStores(s);
    const app = await appFor(s);
    const p = await searchProduct(app, 'לחם', NAMES.requested);
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: PT, radiusKm: 10, preferences: { distanceWeight: 0 } } });
    const [first, second] = res.json().options;
    expect(first.store.id).toBe('1844');
    expect(second.items[0]).toMatchObject({ unitPrice: 6, match: { listedPrice: 9, sizeStatus: 'different' } });
    await app.close();
  });
});

describe('product-detail lookups (GET /products/:barcode) are made only when they can change a price', () => {
  /** one store answers the requested group with `fallback`; the requested product's name may or may not state its size */
  async function detailCalls(requestedName: string, fallback: 'name' | 'chain' | null) {
    const group = { id: 777, name: requestedName, products: [{ itemCode: '7290000777001', itemName: requestedName, isWeighted: false, groupId: 777 }] };
    const s = setup({
      env: { PRICEIL_MAX_BORROWED_SHARE: '1' },
      handlers: [
        (c) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
        (c) => (c.path === '/products/7290000999999' ? { json: envelope({ itemCode: '7290000999999', itemName: NAMES.matched, isWeighted: false }) } : undefined),
        (c) => (c.path === '/basket/compare' ? { json: envelope([{ storeId: 704, storeName: 'x', chain: '', city: null, address: null, total: 9, found: 1, missing: [] }]) } : undefined),
        (c) =>
          c.path === '/basket/total'
            ? { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 9, found: 1, missing: [], items: [{ name: NAMES.matched, itemCode: fallback === 'name' ? '7290000999999' : '7290000777001', price: 9, fallback }] }) }
            : undefined,
      ],
    });
    await seedStores(s);
    const app = await appFor(s);
    const p = await searchProduct(app, 'לחם', requestedName);
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: p.id, qty: 1 }], location: PT, radiusKm: 10 } });
    expect(res.statusCode).toBe(200);
    expect(res.json().options.length).toBeGreaterThan(0);
    await app.close();
    return { lookups: s.fake.calls.filter((c) => c.path === '/products/7290000999999').length, reported: res.json().meta.sourceCalls.productDetails };
  }

  it('requested size known + matched by name: the matched item is looked up (its size normalizes the price)', async () => {
    expect(await detailCalls(NAMES.requested, 'name')).toEqual({ lookups: 1, reported: 1 });
  });
  it('requested size unknown: nothing can be normalized, so no lookup (the shown size falls back to the matched name)', async () => {
    expect(await detailCalls('לחם אחיד פרוס', 'name')).toEqual({ lookups: 0, reported: 0 });
  });
  it('exact and borrowed prices are the same product: no lookup', async () => {
    expect(await detailCalls(NAMES.requested, null)).toEqual({ lookups: 0, reported: 0 });
    expect(await detailCalls(NAMES.requested, 'chain')).toEqual({ lookups: 0, reported: 0 });
  });
});

describe('items found nowhere nearby', () => {
  it('a basket product that no candidate store carries is left out of the comparison for every store and reported in meta.notFoundNearby', async () => {
    const eggs = { id: 11, name: 'ביצים L 12', products: [{ itemCode: '7290000011001', itemName: 'ביצים L 12', isWeighted: false }] };
    const unicorn = { id: 999, name: 'חדקרן קפוא', products: [{ itemCode: '7290000999001', itemName: 'חדקרן קפוא', isWeighted: false }] };
    const s = setup({
      handlers: [
        (c) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: /חדקרן/.test(c.query.q) ? [unicorn] : [eggs], total: 1, page: 1, limit: 40 }) } : undefined),
        (c) => (c.path === '/basket/compare' ? { json: envelope([704, 1844].map((id) => ({ storeId: id, storeName: 'x', chain: '', city: null, address: null, total: 12, found: 1, missing: ['group:999'] }))) } : undefined),
        (c) =>
          c.path === '/basket/total'
            ? { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 12, found: 1, missing: ['group:999'], items: [{ name: 'ביצים L 12', itemCode: '7290000011001', price: 12, fallback: null }, { name: 'חדקרן קפוא', itemCode: '', price: null, fallback: null }] }) }
            : undefined,
      ],
    });
    await seedStores(s);
    const app = await appFor(s);
    const egg = await searchProduct(app, 'ביצים', 'ביצים L 12');
    const uni = await searchProduct(app, 'חדקרן', 'חדקרן קפוא');
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: egg.id, qty: 1 }, { productId: uni.id, qty: 3 }], location: PT, radiusKm: 10 } });
    const body = res.json();
    CompareResponseSchema.parse(body);
    expect(body.meta.notFoundNearby).toEqual([{ productId: uni.id, nameHe: 'חדקרן קפוא' }]);
    for (const o of body.options) {
      expect(o).not.toHaveProperty('missing');
      expect(o.items.map((i: any) => i.productId)).toEqual([egg.id]); // the item found nowhere is left out of the comparison
    }
    expect(body.meta.fullBasket.blockers).toEqual([]);
    await app.close();
  });
});

describe('pack size backfill', () => {
  it('a product registered before sizes were parsed gets its size on the next search', async () => {
    const s = scenario(NAMES.matched, 9, 'name');
    const app = await appFor(s);
    const q = '/v1/products/search?q=' + encodeURIComponent('לחם');
    const first = (await app.inject({ url: q })).json().items[0];
    expect(first.size).toEqual({ value: 0.5, unit: 'kg' });
    await s.h.db.updateTable('products').set({ size_value: null, size_unit: null }).where('id', '=', first.id).execute(); // an old row
    expect((await s.registry.getProducts([first.id]))[0].size).toBeNull();
    const again = (await app.inject({ url: q })).json().items[0];
    expect(again.id).toBe(first.id);
    expect(again.size).toEqual({ value: 0.5, unit: 'kg' });
    await app.close();
  });
});
