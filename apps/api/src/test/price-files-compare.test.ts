import { describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { NominatimGeocoder } from '../geocode/geocoder';
import { filePriceSource } from '../prices/files/compare-source';
import type { PriceRecord } from '../prices/files/price-record';
import { PriceFileRepository } from '../prices/files/repo';
import { envelope } from '../providers/priceil/fake-priceil';
import { NOW, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';
import { straightLineDistance } from '../repos/stores';

/**
 * The compare path with the chains' price files (docs/PHASE11_LAYER1_DESIGN.md, sections 7 and 10): a store served from files is
 * priced from store_prices for products with one barcode; PriceIL group products, other chains and stores on fallback go the
 * existing way. Store 1 is of the files chain (cf), store 2 of a PriceIL-only chain (cp).
 */
const MILK = '7290000000111';
const CUKE = '7290000000333'; // weighted: PriceIL and the files both price it per 100 g
const COFFEE = '7290000000444';
const SUGAR_GROUP = 102;
const WIRE: Record<string, { itemCode: string; itemName: string; isWeighted?: boolean }> = {
  [MILK]: { itemCode: MILK, itemName: 'חלב בקרטון' },
  [CUKE]: { itemCode: CUKE, itemName: 'מלפפון', isWeighted: true },
  [COFFEE]: { itemCode: COFFEE, itemName: 'קפה נמס' },
};
/** what PriceIL answers per store: barcode or `group:<id>` → price */
const PRICEIL: Record<string, Record<string, number>> = {
  1: { [MILK]: 6.5, [CUKE]: 0.79, [COFFEE]: 25, [`group:${SUGAR_GROUP}`]: 4 },
  2: { [MILK]: 6.9, [CUKE]: 0.89, [COFFEE]: 27, [`group:${SUGAR_GROUP}`]: 4.5 },
};
const FILE_AT = new Date(NOW.getTime() - 3 * 3_600_000);

function world() {
  const asked: Array<{ storeId: string; refs: string[] }> = [];
  const s = setup({
    handlers: [
      (c: any) => {
        const m = /^\/products\/(\d+)$/.exec(c.path);
        return m && WIRE[m[1]] ? { json: envelope(WIRE[m[1]]) } : undefined;
      },
      (c: any) => {
        if (c.path !== '/products/groups') return undefined;
        return { json: envelope({ bestMatch: null, allOthers: c.query.q.includes('סוכר') ? [{ id: SUGAR_GROUP, name: 'סוכר לבן', products: [{ itemCode: '7290000000555', itemName: 'סוכר לבן' }] }] : [], total: 1, page: 1, limit: 40 }) };
      },
      (c: any) => (c.path === '/basket/compare' ? { json: envelope([]) } : undefined),
      (c: any) => {
        if (c.path !== '/basket/total') return undefined;
        const at = PRICEIL[c.body.storeId] ?? {};
        const refs = [...(c.body.groupIds as number[]).map((g) => `group:${g}`), ...(c.body.barcodes as string[])];
        asked.push({ storeId: String(c.body.storeId), refs });
        const items = refs.map((r) => ({ name: r, itemCode: r.startsWith('group:') ? '7290000000555' : r, price: at[r] ?? null, fallback: null }));
        return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 1, found: items.filter((i) => i.price !== null).length, missing: refs.filter((r) => at[r] === undefined), items }) };
      },
    ],
  });
  return { s, asked };
}

async function area(opts: { files?: boolean; maxAgeHours?: number; chainOn?: boolean; fileItems?: PriceRecord[]; publishedAt?: Date } = {}) {
  const { s, asked } = world();
  await s.stores.upsertStores(
    [{ id: 'cf', nameHe: 'רשת קבצים' }, { id: 'cp', nameHe: 'רשת אחרת' }],
    [
      { id: '1', chainId: 'cf', name: 's1', address: 'x', city: 'פתח תקוה', lat: PT.lat + 1 / 111.2, lng: PT.lng, precision: 'address' as const },
      { id: '2', chainId: 'cp', name: 's2', address: 'x', city: 'פתח תקוה', lat: PT.lat + 2 / 111.2, lng: PT.lng, precision: 'address' as const },
    ],
  );
  const repo = new PriceFileRepository(s.h.raw);
  if (opts.files) {
    const rec = (barcode: string, price: number, isWeighted = false): PriceRecord => ({ barcode, price, isWeighted, internalCode: false, name: barcode, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
    const items = opts.fileItems ?? [rec(MILK, 6.5), rec(CUKE, 0.79, true), rec(COFFEE, 25)];
    const run = repo.startRun('cf', 'full', NOW);
    repo.applyFull(run, { chainId: 'cf', fileStoreId: '75', kind: 'PriceFull', fileName: 'PriceFull-75', publishedAt: opts.publishedAt ?? FILE_AT, hash: 'h1', bytes: 100 }, ['1'], items, NOW);
    repo.setChainSource('cf', { servedFrom: opts.chainOn === false ? 'priceil' : 'files', reason: null, passStreak: 2, agreementPassedAt: NOW.toISOString(), pinned: false }, NOW);
  }
  const app = await buildApp({
    env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => NOW, prices: s.prices,
    priceFiles: opts.files ? { status: () => ({ mode: 'on', chains: [] }), compare: filePriceSource(repo, { chains: new Set(['cf']), maxAgeHours: opts.maxAgeHours ?? 36 }) } : undefined,
  });
  const milk = await searchProduct(app, MILK, 'חלב בקרטון');
  const cuke = await searchProduct(app, CUKE, 'מלפפון');
  const coffee = await searchProduct(app, COFFEE, 'קפה נמס');
  const sugar = await searchProduct(app, 'סוכר', 'סוכר לבן');
  const compare = async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [milk, cuke, coffee, sugar].map((p) => ({ productId: p.id, qty: 1 })), location: PT, radiusKm: 30 } });
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  return { s, app, asked, repo, compare, ids: { milk: milk.id, cuke: cuke.id, coffee: coffee.id, sugar: sugar.id } };
}

const byStore = (body: any) => Object.fromEntries([...body.options].map((o: any) => [o.store.id, o]));

describe('compare path with price files (Phase 11 Layer 1, section 7)', () => {
  it('a files store is priced from store_prices: PriceIL is asked there only for the group product; the response says where prices came from', async () => {
    const { app, asked, compare, s, ids } = await area({ files: true });
    const body = await compare();
    const o = byStore(body);
    expect(o['1']).toMatchObject({ priceSource: 'files', pricesPublishedAt: FILE_AT.toISOString(), complete: true });
    expect(o['2']).toMatchObject({ priceSource: 'priceil', pricesPublishedAt: null });
    // store 1: one breakdown, for the sugar group only; store 2: everything
    expect(asked.filter((a) => a.storeId === '1').flatMap((a) => a.refs)).toEqual([`group:${SUGAR_GROUP}`]);
    expect(asked.filter((a) => a.storeId === '2').flatMap((a) => a.refs).sort()).toEqual([COFFEE, CUKE, MILK, `group:${SUGAR_GROUP}`].sort());
    // weighted: per 100 g in the file, per kg in the engine (as with PriceIL)
    const cuke = o['1'].items.find((i: any) => i.productId === ids.cuke);
    expect(cuke.unitPrice).toBe(7.9);
    // file prices are never written to price_cache and never queued for a PriceIL refresh
    const cached = s.h.raw.prepare("SELECT product_id FROM price_cache WHERE store_id = '1'").pluck().all();
    expect(cached).toEqual([ids.sugar]);
    expect((await s.prices.cache.takeDue(50, new Date(NOW.getTime() + 48 * 3_600_000))).filter((j) => j.storeId === '1').flatMap((j) => j.productIds)).not.toContain(ids.milk);
    await app.close();
  });

  it('golden: with store_prices holding the numbers PriceIL gives, the ranking and every price are the same as today', async () => {
    const today = await area();
    const before = await today.compare();
    await today.app.close();
    const withFiles = await area({ files: true });
    const after = await withFiles.compare();
    await withFiles.app.close();
    // product ids are made per database: compare lines by product name
    const shape = (b: any, ids: Record<string, string>) => {
      const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
      return b.options.map((o: any) => ({ rank: o.rank, store: o.store.id, finalTotal: o.finalTotal, subtotal: o.subtotal, complete: o.complete, items: o.items.map((i: any) => [name[i.productId], i.unitPrice, i.regularTotal, i.finalTotal, i.priceSource]).sort() }));
    };
    expect(shape(after, withFiles.ids)).toEqual(shape(before, today.ids));
    expect(before.options.map((o: any) => o.priceSource)).toEqual(['priceil', 'priceil']);
    expect(byStore(after)['1'].priceSource).toBe('files'); // not vacuous: store 1 really was priced from its file
  });

  it("a barcode the store's file does not list is not sold there: missing, never borrowed from PriceIL", async () => {
    const rec = (barcode: string, price: number, isWeighted = false): PriceRecord => ({ barcode, price, isWeighted, internalCode: false, name: barcode, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
    const { app, asked, compare, ids } = await area({ files: true, fileItems: [rec(MILK, 6.5), rec(CUKE, 0.79, true)] });
    const body = await compare();
    const s1 = [...body.options].find((o: any) => o.store.id === '1');
    expect(s1).toMatchObject({ complete: false, priceSource: 'files' });
    expect(s1.missingItems.map((m: any) => m.productId)).toEqual([ids.coffee]);
    expect(asked.filter((a) => a.storeId === '1').flatMap((a) => a.refs)).not.toContain(COFFEE);
    await app.close();
  });

  it('a chain on fallback, or a store whose file is too old, uses the existing PriceIL path', async () => {
    for (const opts of [{ chainOn: false }, { publishedAt: new Date(NOW.getTime() - 40 * 3_600_000) }]) {
      const { app, asked, compare } = await area({ files: true, ...opts });
      const o = byStore(await compare());
      expect(o['1']).toMatchObject({ priceSource: 'priceil', pricesPublishedAt: null });
      expect(asked.filter((a) => a.storeId === '1').flatMap((a) => a.refs)).toContain(MILK);
      await app.close();
    }
  });

  it("a store whose file is current but whose own checks put it on PriceIL (S1) uses PriceIL", async () => {
    const { app, compare, repo } = await area({ files: true });
    repo.setServedFrom(['1'], 'priceil', 'S1');
    expect(byStore(await compare())['1'].priceSource).toBe('priceil');
    await app.close();
  });
});
