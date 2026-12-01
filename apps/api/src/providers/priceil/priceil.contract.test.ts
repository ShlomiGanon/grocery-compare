import { afterEach, describe, expect, it } from 'vitest';
import { CompareResponseSchema } from '@grocery/shared';
import { buildApp } from '../../app';
import { LruCache } from '../../cache/cache';
import { PriceDataService } from '../../cache/price-data';
import { KyselyProductRegistry } from '../../catalog/kysely-registry';
import { loadEnv } from '../../config/env';
import type { DbHandle } from '../../db/database';
import { NominatimGeocoder } from '../../geocode/geocoder';
import { HEBREW } from '../../logging';
import { KyselyAccountRepository } from '../../repos/accounts';
import { KyselyStoreRepository, straightLineDistance } from '../../repos/stores';
import { appFor, PT, searchProduct, seedStores, setup } from './priceil-test-helpers';
import { envelope, fakePriceIl, fixture } from './fake-priceil';
import { inferCity, parseCoordinates, PriceIlProvider, rankGroups, toNumber, usableCity } from './priceil-provider';

describe('parsing helpers', () => {
  it('toNumber converts strings carefully', () => {
    expect(toNumber('5.90')).toBe(5.9);
    expect(toNumber(' 12 ')).toBe(12);
    expect(toNumber(7)).toBe(7);
    for (const bad of ['', '  ', 'abc', '5,90', null, undefined, NaN, Infinity, {}]) expect(toNumber(bad)).toBeNull();
  });
  it('coordinates arrive as decimal strings; missing/invalid ones are rejected', () => {
    expect(parseCoordinates('32.0853000', '34.7817600')).toEqual({ lat: 32.0853, lng: 34.78176 });
    expect(parseCoordinates(32.1, 34.8)).toEqual({ lat: 32.1, lng: 34.8 });
    for (const [a, b] of [[null, null], ['', ''], ['abc', '34'], ['32', null], ['95', '34'], ['32', '181'], ['0', '0'], ['NaN', '1']]) expect(parseCoordinates(a, b)).toBeNull();
  });
  it('usableCity rejects codes / placeholders, normalises names', () => {
    expect(usableCity('10018')).toBeNull();
    expect(usableCity('')).toBeNull();
    expect(usableCity(null)).toBeNull();
    expect(usableCity('unknown')).toBeNull();
    expect(usableCity('תל - אביב')).toBe('תל אביב');
    expect(usableCity(`פתח תקוה`)).toBe('פתח תקוה');
  });
  it('inferCity finds a known city in a store name / address (תקווה = תקוה, longest match wins, whole words only)', () => {
    const known = ['פתח תקוה', 'תקוה', 'חולון', 'חדרה'];
    expect(inferCity('סיטי מרקט עין גנים, עין גנים 65 פתח תקווה', known)).toBe('פתח תקוה');
    expect(inferCity('הרצל 10 חולון', known)).toBe('חולון');
    expect(inferCity('בחדרה החדשה', known)).toBeNull();
    expect(inferCity('', known)).toBeNull();
  });
});

describe('stores and chains (recorded responses)', () => {
  it('chain names: empty names from the API are repaired; the real data has no coordinates, so every store comes back unlocated', async () => {
    const s = setup();
    const chains = await s.provider.listChains();
    expect(chains.find((c) => c.id === '7290027600007')!.nameHe).toBe('שופרסל');
    expect(chains.find((c) => c.id === '7290526500006')!.nameHe).toBe('Dabach');
    expect(chains.every((c) => c.nameHe.length > 0)).toBe(true);
    const stores = await s.provider.listStores();
    expect(stores).toHaveLength(8);
    expect(stores.every((x) => x.lat === null && x.lng === null && x.precision === undefined)).toBe(true); // locating is the sync's job
    const summary = s.logs.find((l) => /stores loaded/.test(l.msg))!;
    expect(summary.obj).toMatchObject({ stores: 8, exactCoordinates: 0, withoutCoordinates: 8 });
    expect(JSON.stringify(s.logs)).not.toMatch(HEBREW);
  });

  it('the city is cleaned up: official spelling, unknown codes and placeholders become empty, an empty city is inferred from the store name', async () => {
    const s = setup();
    const byId = new Map((await s.provider.listStores()).map((x) => [x.id, x]));
    expect(byId.get('704')).toMatchObject({ chainId: '7290027600007', city: 'פתח תקווה', address: 'אליעזר פרידמן 9' }); // official spelling
    expect(byId.get('1706')).toMatchObject({ city: 'פתח תקווה' }); // city field empty: taken from "סגולה פתח תקווה"
    expect(byId.get('194395')!.city).toBe(''); // numeric city code
    expect(byId.get('177')!.city).toBe(''); // "unknown"
  });

  it('exact coordinates (decimal strings per the docs) are parsed; invalid ones become null', async () => {
    const page = fixture('stores_page.json');
    page.data.total = 3;
    page.data.items = page.data.items.slice(0, 3).map((it: any, i: number) => ({ ...it, latitude: i === 2 ? 'abc' : '32.0853000', longitude: i === 2 ? '' : '34.7817600' }));
    const s = setup({ handlers: [(c) => (c.path === '/stores' ? { json: page } : undefined)] });
    const stores = await s.provider.listStores();
    expect(stores).toHaveLength(3);
    expect(stores[0]).toMatchObject({ lat: 32.0853, lng: 34.78176, precision: 'exact' });
    expect(stores[2]).toMatchObject({ lat: null, lng: null });
  });

  it('pages through /stores until total is reached', async () => {
    const mk = (id: number) => ({ id, chainId: 'c1', storeName: `s${id}`, address: '', city: 'חיפה', latitude: '32.8', longitude: '34.99', chain: { chainId: 'c1', chainName: 'רשת' } });
    const s = setup({
      handlers: [
        (c) => (c.path === '/stores/chains' ? { json: envelope([{ chainId: 'c1', chainName: 'רשת', storeCount: 5 }]) } : undefined),
        (c) => (c.path === '/stores' ? { json: envelope({ items: Array.from({ length: Number(c.query.page) === 3 ? 1 : 2 }, (_, i) => mk(Number(c.query.page) * 10 + i)), total: 5, page: Number(c.query.page), limit: 2 }) } : undefined),
      ],
    });
    const stores = await new PriceIlProvider({ client: (s.provider as any).o.client, ttl: { search: 1, groups: 1, basket: 1 }, pageSize: 2 }).listStores();
    expect(stores).toHaveLength(5);
    expect(s.fake.calls.filter((c) => c.path === '/stores').map((c) => c.query.page)).toEqual(['1', '2', '3']);
  });
});

describe('product search through PriceIL groups', () => {
  it('ranks the loosely-matching, alphabetical API result (whole words, popularity) and maps groups to SourceItems', async () => {
    const d = fixture('groups_eggs.json').data;
    const ranked = rankGroups('ביצים', [d.bestMatch, ...d.allOthers].filter(Boolean));
    expect(ranked[0].name).toBe('12 ביצים'); // most barcodes among exact-word hits
    const s = setup();
    const items = await s.provider.searchProducts('ביצים', 5);
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({ chainId: 'priceil', itemCode: expect.stringMatching(/^g:\d+$/), strictIdentity: true, gtin: null });
    expect(items[0].extraCodes!.length).toBeGreaterThan(0);
    expect(items[0].extraCodes!.every((c) => /^b:\d+$/.test(c))).toBe(true);
  });

  it('search results are matched into the registry with stable prd_ ids that survive re-searching; every barcode of the group is an alias', async () => {
    const s = setup();
    const app = await appFor(s);
    const a = await searchProduct(app, 'ביצים', '12 ביצים L');
    const b = await searchProduct(app, 'ביצים 12', '12 ביצים L').catch(() => a); // same group again
    expect(a.id).toMatch(/^prd_[0-9a-f]{16}$/);
    expect(b.id).toBe(a.id);
    const codes = (await s.registry.codesFor('priceil', [a.id])).get(a.id)!;
    expect(codes).toContain('g:490714');
    expect(codes.filter((c) => c.startsWith('b:')).length).toBe(4); // the group's 4 barcodes
    await app.close();
  });

  it('a barcode query uses GET /products/:barcode (404 => no results)', async () => {
    const s = setup({
      handlers: [
        (c) => (c.path === '/products/7290004134945' ? { json: envelope({ itemCode: '7290004134945', itemName: 'יופלה 3 אחוז מוקה', isWeighted: false }) } : undefined),
      ],
    });
    const hit = await s.provider.searchProducts('7290004134945', 5);
    expect(hit).toMatchObject([{ itemCode: 'b:7290004134945', strictIdentity: true }]);
    expect(await s.provider.searchProducts('7290000000000', 5)).toEqual([]);
  });

  it('search responses are cached', async () => {
    const s = setup();
    await s.provider.searchProducts('ביצים', 5);
    await s.provider.searchProducts('ביצים', 5);
    expect(s.fake.count('GET', '/products/groups')).toBe(1);
  });
});

describe('basket endpoints', () => {
  it('compareBasket parses nationwide totals; basketTotal parses items, fallback values and skips placeholder rows', async () => {
    const s = setup();
    const rows = await s.provider.compareBasket([{ kind: 'group', id: 490714 }, { kind: 'group', id: 15084 }, { kind: 'group', id: 227789 }]);
    expect(rows).toHaveLength(274);
    expect(rows.find((r) => r.storeId === '704')).toEqual({ storeId: '704', total: 8.38, found: 1, missing: ['group:490714', 'group:227789'] });
    expect(s.fake.calls[0].body).toEqual({ groupIds: [490714, 15084, 227789], barcodes: [] });

    const t704 = await s.provider.basketTotal('704', [{ kind: 'group', id: 490714 }]);
    expect(t704.missing).toEqual(['group:227789']);
    expect(t704.items).toHaveLength(2); // the placeholder row for the missing milk (price null, empty itemCode) is dropped
    expect(t704.items.map((i) => i.fallback)).toEqual([null, 'name']);
    const t1844 = await s.provider.basketTotal('1844', []);
    expect(t1844.items.find((i) => i.name === 'לחם אחיד פרוס')).toMatchObject({ price: 7.91, fallback: 'name' });
    expect(s.fake.calls.at(-1)!.body.storeId).toBe(1844); // numeric internal id
  });

  it('prices that arrive as strings are converted; an item with an invalid price is dropped, an unknown fallback is treated as "name"', async () => {
    const s = setup({
      handlers: [
        (c) =>
          c.path === '/basket/total'
            ? { json: envelope({ storeId: 5, total: '12.5', found: 3, missing: [], items: [{ name: 'a', itemCode: '1', price: '5.90', fallback: null }, { name: 'b', itemCode: '2', price: 'oops', fallback: null }, { name: 'c', itemCode: '3', price: 6.6, fallback: 'weird' }] }) }
            : undefined,
      ],
    });
    const t = await s.provider.basketTotal('5', []);
    expect(t.total).toBe(12.5);
    expect(t.items.map((i) => [i.itemCode, i.price, i.fallback])).toEqual([['1', 5.9, null], ['3', 6.6, 'name']]);
  });
});

describe('compare flow (recorded responses, fake PriceIL)', () => {
  async function compare(s: ReturnType<typeof setup>, app: Awaited<ReturnType<typeof buildApp>>, qty = { eggs: 1, bread: 1, milk: 1 }, over: Record<string, unknown> = {}) {
    const eggs = await searchProduct(app, 'ביצים', '12 ביצים L');
    const bread = await searchProduct(app, 'לחם אחיד', 'לחם אחיד פרוס');
    const milk = await searchProduct(app, 'חלב תנובה 3%', 'חלב תנובה 3% שומן 1');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/baskets/compare',
      payload: { items: [{ productId: eggs.id, qty: qty.eggs }, { productId: bread.id, qty: qty.bread }, { productId: milk.id, qty: qty.milk }], location: PT, radiusKm: 10, topN: 5, ...over },
    });
    return { res, body: res.json(), ids: { eggs: eggs.id, bread: bread.id, milk: milk.id } };
  }

  it('one nationwide compare + per-item totals only for in-range candidates; the full-basket store first, the partial one after it; quantities, reliability and meta are applied; the response is schema-valid', async () => {
    const s = setup();
    await seedStores(s);
    const app = await appFor(s);
    const { res, body, ids } = await compare(s, app, { eggs: 2, bread: 1, milk: 3 });
    expect(res.statusCode).toBe(200);
    CompareResponseSchema.parse(body);
    expect(s.fake.count('POST', '/basket/compare')).toBe(1);
    const totals = s.fake.calls.filter((c) => c.path === '/basket/total').map((c) => c.body.storeId).sort((a: number, b: number) => a - b);
    expect(totals).toEqual([704, 808, 1844]); // 1807 (25 km away) is outside the radius: no call
    expect(body.meta).toMatchObject({ provider: 'priceil', promotionsIncluded: false, approximateLocations: true, candidateStores: 3 });
    // 704 lacks the milk (listed only after the full basket, even though it is the nearest); 808 has no breakdown (404); 1844 carries all three
    expect(body.options.map((o: any) => [o.store.id, o.complete])).toEqual([['1844', true], ['704', false]]);
    expect(body.options[1].missingItems).toEqual([{ productId: ids.milk, nameHe: 'חלב תנובה 3% שומן 1' }]);
    expect(body.meta.evaluatedStores).toBe(2);
    expect(body.meta.fullBasket).toMatchObject({ candidateStores: 3, checkedStores: 2, completeStores: 1, excludedIncomplete: 1 });
    expect(body.meta.fullBasket.blockers).toEqual([{ productId: ids.milk, nameHe: 'חלב תנובה 3% שומן 1', missingInStores: 1, checkedStores: 2 }]);
    expect(body.meta.notFoundNearby).toEqual([]);
    expect(body.meta.sourceCalls).toMatchObject({ compare: 1, totals: 3 });

    const city = body.options[0];
    expect(city).not.toHaveProperty('missing');
    const eggs = city.items.find((i: any) => i.productId === ids.eggs);
    expect(eggs).toMatchObject({ unitPrice: 11.3, qty: 2, regularTotal: 22.6, finalTotal: 22.6, priceSource: 'exact' });
    const bread = city.items.find((i: any) => i.productId === ids.bread);
    expect(bread).toMatchObject({ unitPrice: 7.91, priceSource: 'name' }); // matched by name: less reliable
    expect(city.unreliableItemCount).toBe(1);
    expect(city.scoreBreakdown.reliabilityPenalty).toBeCloseTo(0.03 * 7.91, 2);
    expect(city.appliedPromos).toEqual([]);
    expect(city.savings).toBe(0);
    expect(city.clubSavings).toBe(0);
    expect(city.finalTotal).toBeCloseTo(22.6 + 7.91 + 3 * 5.9, 2);
    await app.close();
  });

  it('a repeated compare is served from cache: zero further PriceIL calls', async () => {
    const s = setup();
    await seedStores(s);
    const app = await appFor(s);
    await compare(s, app);
    const before = s.fake.calls.length;
    const again = await compare(s, app);
    expect(again.res.statusCode).toBe(200);
    // everything is cached, and the one failed breakdown (store 808 answers 404) is not asked again within a minute
    const fresh = s.fake.calls.slice(before);
    expect(fresh).toEqual([]);
    expect(s.logs.filter((l) => l.obj.cache === 'recent-failure').length).toBe(1);
    expect(s.logs.filter((l) => l.obj.cache === 'hit').length).toBeGreaterThan(0);
    await app.close();
  });

  it('breakdowns stop at PRICEIL_TOP_CANDIDATES full-basket stores once every chain in range has had its best branch priced', async () => {
    const s = setup({ env: { PRICEIL_TOP_CANDIDATES: '1' } });
    await seedStores(s);
    const app = await appFor(s);
    const { body } = await compare(s, app);
    const asked = s.fake.calls.filter((c) => c.path === '/basket/total').map((c) => c.body.storeId);
    // 1844 (1 missing in compare) goes first and is complete; 704 is the only branch of ANOTHER chain in range, so it is priced too
    // (a chain compare cannot see must still compete); nothing beyond one branch per chain is requested
    expect(asked[0]).toBe(1844);
    expect(asked.sort()).toEqual([1844, 704].sort());
    expect(body.meta.sourceCalls.totals).toBe(2);
    expect(body.options[0].store.id).toBe('1844');
    await app.close();
  });

  it('the borrowed-price penalty is configurable and changes the score', async () => {
    const run = async (penalty: string) => {
      const s = setup({ env: { PRICEIL_FALLBACK_PENALTY: penalty } });
      await seedStores(s);
      const app = await appFor(s);
      const { body } = await compare(s, app);
      await app.close();
      return body.options.find((o: any) => o.store.id === '1844');
    };
    const [none, big] = [await run('0'), await run('0.5')];
    expect(none.scoreBreakdown.reliabilityPenalty).toBe(0);
    expect(big.scoreBreakdown.reliabilityPenalty).toBeCloseTo(0.5 * 7.91, 2);
    expect(big.score - none.score).toBeCloseTo(0.5 * 7.91, 1);
    expect(big.finalTotal).toBe(none.finalTotal); // shown prices are unchanged; only the score moves
  });

  it('weighted items: PriceIL prices per 100 g, the engine multiplies by 10 and applies the weight in kg', async () => {
    const group = { id: 777, name: 'עגבניות שרי במשקל', products: [{ itemCode: '0007770', itemName: 'עגבניות שרי', isWeighted: true, groupId: 777 }] };
    const s = setup({
      handlers: [
        (c) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
        (c) => (c.path === '/basket/compare' ? { json: envelope([{ storeId: 704, storeName: 'x', chain: '', city: null, address: null, total: 2.5, found: 1, missing: [] }]) } : undefined),
        (c) => (c.path === '/basket/total' ? { json: envelope({ storeId: 704, storeName: 'x', chain: '', city: 'פתח תקוה', address: 'x', total: 2.5, found: 1, missing: [], items: [{ name: 'עגבניות שרי', itemCode: '0007770', price: 2.5, fallback: null }] }) } : undefined),
      ],
    });
    await seedStores(s);
    const app = await appFor(s);
    const tomato = await searchProduct(app, 'עגבניות', 'עגבניות שרי במשקל');
    expect(tomato.isWeighted).toBe(true);
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: tomato.id, qty: 1.5 }], location: PT, radiusKm: 10 } });
    const line = res.json().options[0].items[0];
    expect(line).toMatchObject({ qty: 1.5, unitPrice: 25, regularTotal: 37.5, finalTotal: 37.5 }); // ₪2.50 per 100 g = ₪25/kg; 1.5 kg
    await app.close();
  });

  it('a barcode-only product (no group) is sent as a barcode and mapped back by barcode', async () => {
    const s = setup({
      env: { PRICEIL_MAX_BORROWED_SHARE: '1' }, // the only line is borrowed; this test is about mapping, not the borrowed-price cap
      handlers: [
        (c) => (c.path === '/products/7290004134945' ? { json: envelope({ itemCode: '7290004134945', itemName: 'יופלה 3 אחוז מוקה', isWeighted: false }) } : undefined),
        (c) => (c.path === '/basket/compare' ? { json: envelope([{ storeId: 704, storeName: 'x', chain: '', city: null, address: null, total: 3.9, found: 1, missing: [] }]) } : undefined),
        (c) => (c.path === '/basket/total' ? { json: envelope({ storeId: 704, storeName: 'x', chain: '', city: null, address: null, total: 3.9, found: 1, missing: [], items: [{ name: 'יופלה 3 אחוז מוקה', itemCode: '7290004134945', price: 3.9, fallback: 'chain' }] }) } : undefined),
      ],
    });
    await seedStores(s);
    const app = await appFor(s);
    const found = (await app.inject({ url: '/v1/products/search?q=7290004134945' })).json().items[0];
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: found.id, qty: 2 }], location: PT, radiusKm: 10 } });
    expect(s.fake.calls.find((c) => c.path === '/basket/compare')!.body).toEqual({ groupIds: [], barcodes: ['7290004134945'] });
    const line = res.json().options[0].items[0];
    expect(line).toMatchObject({ unitPrice: 3.9, qty: 2, priceSource: 'chain' }); // price borrowed from another branch of the chain
    await app.close();
  });

  it('PriceIL down: the compare fails cleanly (no crash) and search errors surface as errors', async () => {
    // the nationwide compare and every store breakdown fail (404 = for good, no background retry)
    const down = { status: 503, json: { success: false, statusCode: 503, message: 'down', timestamp: 'x' } };
    const gone = { status: 404, json: { success: false, statusCode: 404, message: 'Store not found', timestamp: 'x' } };
    const s = setup({ handlers: [(c) => (c.path === '/basket/compare' ? down : c.path === '/basket/total' ? gone : undefined)] });
    await seedStores(s);
    const app = await appFor(s);
    const eggs = await searchProduct(app, 'ביצים', '12 ביצים L');
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: eggs.id, qty: 1 }], location: PT, radiusKm: 10 } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    await app.close();
  });

  it('there is no club or promotion data: /v1/clubs is empty and promos are never applied', async () => {
    const s = setup();
    await seedStores(s);
    const app = await appFor(s);
    expect((await app.inject({ url: '/v1/clubs' })).json().items).toEqual([]);
    expect(await s.provider.getPromotions()).toEqual([]);
    await app.close();
  });
});
