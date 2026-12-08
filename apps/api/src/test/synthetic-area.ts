import { buildApp } from '../app';
import { areaSnapshots } from '../compare/snapshots';
import { NominatimGeocoder } from '../geocode/geocoder';
import { PackSizeRepository } from '../prices/pack-sizes';
import { filePriceSource } from '../prices/files/compare-source';
import type { PriceRecord } from '../prices/files/price-record';
import { PriceFileRepository } from '../prices/files/repo';
import { URGENCY } from '../providers/priceil/client';
import { envelope } from '../providers/priceil/fake-priceil';
import { priceIlWorld, WORLD_NOW } from '../providers/priceil/priceil-world';
import { straightLineDistance } from '../repos/stores';
import { PromotionRepository, type ParsedPromotion } from '../transparency/repo';

/**
 * The synthetic area of Phase 11 Layer 3 (docs/PHASE11_LAYER3_DESIGN.md sections 5 and 6): seeded, fully known locally, no network
 * (a fake PriceIL answers in process). Shared by the golden corpus (40 stores, CI) and the speed measurement (300 stores,
 * `pnpm --filter @grocery/api engine:measure`), so both run on the same kind of data. Free of the test runner.
 *
 * Stores of five chains, nearest first along one line from the centre: c1 has promotions of every Phase 10 rule and a club; cf is
 * served from its files; cg is a files chain on fallback; one cf file is past the 36 h age; one c2 store's cache rows are stale; one
 * c2 store has no known location. Products: weighted ones, sizes that differ between name-matched items, borrowed prices, one item
 * no store carries.
 */
export const AREA_NOW = WORLD_NOW;
export const CENTRE = { lat: 32.0889, lng: 34.8864 };
const H = 3_600_000;
export const CHAINS = ['c1', 'c2', 'c3', 'cf', 'cg'] as const;
export const CLUB = 'c1:2';
export const UNLOCATED = { id: '9999', chainId: 'c2' };
export const STALE_STORE = '1002'; // c2: its cache rows are older than PRICE_CACHE_TTL_HOURS
export const OLD_FILE_STORE = '1014'; // cf: its file is past the 36 h age, so PriceIL's cached prices serve it

export const code = (i: number) => `72901000${String(i).padStart(5, '0')}`;
const alt = (i: number) => `72911000${String(i).padStart(5, '0')}`; // the item a store sells under a name match
const filler = (i: number) => `7292${String(i).padStart(9, '0')}`;
const weighted = (i: number) => i % 9 === 4;
export const nameOf = (i: number) => (weighted(i) ? `ירק טרי ${i}` : `מוצר בדיקה ${i} ${[500, 750, 1000][i % 3]} גרם`);

/** a deterministic number in [0, 1) per key */
export function unit(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

export interface AreaOptions {
  /** stores in the area (ids 1001…) */
  stores?: number;
  /** basket products known to PriceIL (the last one is carried nowhere) */
  products?: number;
  /** km between consecutive stores, from 0.2 km out */
  spacingKm?: number;
  /** extra barcodes in every files store's file (shelf realism for the slice read; not basket products) */
  fillerPerFilesStore?: number;
  env?: Record<string, string>;
  /** the snapshots' heap reading (pause tests) */
  heapUse?: () => number;
  /** more app wiring (a log stream, a sampler) */
  deps?: Partial<Parameters<typeof buildApp>[0]>;
}

export async function syntheticArea(o: AreaOptions = {}) {
  const nStores = o.stores ?? 40;
  const nProducts = o.products ?? 60;
  const nobody = nProducts - 1;
  const STORES = Array.from({ length: nStores }, (_, k) => ({ id: String(1001 + k), chainId: CHAINS[k % CHAINS.length], km: 0.2 + k * (o.spacingKm ?? 0.3) }));

  /** what PriceIL answers for product i at a store (per 100 g when weighted) */
  const wire = (storeId: string, i: number): { price: number; fallback: null | 'name' | 'chain' } | null => {
    const u = unit(`${storeId}:${i}`);
    if (i === nobody || u < 0.08) return null;
    const base = weighted(i) ? 0.5 + unit(`p${i}`) * 3 : 3 + unit(`p${i}`) * 40;
    const price = Math.round(base * (0.85 + u * 0.3) * 100) / 100;
    return { price, fallback: u > 0.95 ? 'chain' : u > 0.88 && !weighted(i) ? 'name' : null };
  };
  const handlers = [
    (c: any) => {
      const m = /^\/products\/(\d+)$/.exec(c.path);
      if (!m) return undefined;
      const k = Number(m[1].slice(8));
      if (m[1] === code(k) && k < nProducts) return { json: envelope({ itemCode: m[1], itemName: nameOf(k), isWeighted: weighted(k) }) };
      if (m[1] === alt(k) && k < nProducts) return { json: envelope({ itemCode: m[1], itemName: `${nameOf(k)} גדול`, quantity: '1', unitQty: 'קילוגרם' }) };
      return undefined;
    },
    (c: any) => (c.path === '/basket/compare' ? { json: envelope([]) } : undefined),
    (c: any) => {
      if (c.path !== '/basket/total') return undefined;
      const sid = String(c.body.storeId);
      const items: any[] = [];
      const missing: string[] = [];
      for (const r of c.body.barcodes as string[]) {
        const i = Number(r.slice(8));
        const w = wire(sid, i);
        if (!w) missing.push(r);
        else items.push({ name: nameOf(i), itemCode: w.fallback === 'name' ? alt(i) : r, price: w.price, fallback: w.fallback });
      }
      return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 1, found: items.length, missing, items }) };
    },
  ];
  const s = priceIlWorld({
    handlers,
    rateLimit: 1_000_000, // the area is priced store by store up front
    env: {
      // the classic path never runs out of time here, and the promotion search is bounded by states only (section 3)
      COMPARE_BUDGET_MS: '60000', PROMO_MAX_MILLIS: '600000', PROMO_TOTAL_MILLIS: '600000', PROMO_MAX_STATES: '20000',
      FAST_ENGINE_DEADLINE_MS: '60000', MAX_UNLOCATED_STORES: '3', RATE_LIMIT_MAX: '1000000', COMPARE_RATE_LIMIT_MAX: '1000000',
      ...o.env,
    },
  });
  const near = (km: number) => ({ lat: CENTRE.lat + km / 111.2, lng: CENTRE.lng });
  await s.stores.upsertStores(
    CHAINS.map((id) => ({ id, nameHe: `רשת ${id}` })),
    [
      ...STORES.map((x) => ({ id: x.id, chainId: x.chainId, name: `סניף ${x.id}`, address: 'x', city: 'פתח תקוה', precision: 'address' as const, ...near(x.km) })),
      { id: UNLOCATED.id, chainId: UNLOCATED.chainId, name: 'סניף ללא מיקום', address: '', city: '', lat: null, lng: null, precision: 'unknown' as const },
    ] as any,
  );
  // files: every cf and cg store has a full file (a little cheaper than PriceIL); cg is on fallback, one cf file is too old
  const files = new PriceFileRepository(s.h.raw);
  for (const chainId of ['cf', 'cg'] as const) {
    for (const st of STORES.filter((x) => x.chainId === chainId)) {
      const records: PriceRecord[] = [];
      for (let i = 0; i < nProducts; i++) {
        const p = wire(st.id, i);
        if (p && unit(`f${st.id}:${i}`) > 0.1)
          records.push({ barcode: code(i), price: Math.round(p.price * 0.97 * 100) / 100, isWeighted: weighted(i), internalCode: false, name: nameOf(i), manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
      }
      for (let i = 0; i < (o.fillerPerFilesStore ?? 0); i++)
        records.push({ barcode: filler(i), price: 5 + (i % 40), isWeighted: false, internalCode: false, name: `פריט מדף ${i}`, manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
      const publishedAt = new Date(AREA_NOW.getTime() - (st.id === OLD_FILE_STORE ? 50 : 3) * H);
      files.applyFull(files.startRun(chainId, 'full', AREA_NOW), { chainId, fileStoreId: st.id, kind: 'PriceFull', fileName: `PriceFull-${st.id}`, publishedAt, hash: st.id, bytes: 1 }, [st.id], records, AREA_NOW);
    }
    files.setChainSource(chainId, { servedFrom: chainId === 'cf' ? 'files' : 'priceil', reason: chainId === 'cg' ? 'fitness' : null, passStreak: 2, agreementPassedAt: AREA_NOW.toISOString(), pinned: false }, AREA_NOW);
  }
  // promotions of c1, current at AREA_NOW
  const promotions = new PromotionRepository(s.h.db);
  const c1 = STORES.filter((x) => x.chainId === 'c1').map((x) => x.id);
  await promotions.replaceStoreFile({ chainId: 'c1', fileStoreId: c1[0], storeIds: c1, fileName: 'f', publishedAt: new Date(AREA_NOW.getTime() - 5 * H), fetchedAt: AREA_NOW, hash: 'h' }, PROMOS, {});
  const packSizes = new PackSizeRepository(s.h.raw);
  let clock = AREA_NOW;
  const snapshots = areaSnapshots(s.env, s.h, { now: () => clock.getTime(), heapUse: o.heapUse });
  const deps: Parameters<typeof buildApp>[0] = {
    env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => clock, prices: s.prices,
    clubRegistry: { chains: [{ chainId: 'c1', has_club_data: true, promo_on_top: true, clubs: [{ code: '2', nameHe: 'מועדון c1' }] }] },
    promotions: { repo: promotions, maxAgeHours: 36, chains: new Set(['c1']), chainFailed: () => false },
    priceFiles: { status: () => ({ mode: 'on', chains: [] }), compare: filePriceSource(files, { chains: new Set(['cf', 'cg']), maxAgeHours: 36 }) },
    packSizes,
    snapshots,
    ...o.deps,
  };
  const app = await buildApp(deps);
  const products: Array<{ id: string; nameHe: string; isWeighted: boolean }> = [];
  for (let i = 0; i < nProducts; i++) {
    const res = await app.inject({ url: `/v1/products/search?q=${code(i)}&limit=10` });
    const p = res.json().items.find((x: any) => x.nameHe === nameOf(i));
    if (!p) throw new Error(`synthetic product ${i} not found by search`);
    products.push(p);
  }
  // every store priced once, as the background refresh leaves an area: comparisons need no source call
  const { priced } = await s.prices.fetcher.sourceProducts(products);
  for (const st of [...STORES, UNLOCATED]) await s.prices.fetcher.fetchStore(st.id, priced, { urgency: { level: URGENCY.BACKGROUND } });
  s.h.raw.prepare('UPDATE price_cache SET fetched_at = ? WHERE store_id = ?').run(new Date(AREA_NOW.getTime() - 10 * H).toISOString(), STALE_STORE);
  // one name-matched item's size is known from an earlier lookup
  packSizes.put(alt(17), { value: 1, unit: 'kg' }, AREA_NOW);
  return {
    s,
    app,
    /** what the app was built from (a second app over the same database: deps with changes) */
    deps,
    snapshots,
    products,
    stores: STORES,
    nobody,
    setClock: (d: Date) => void (clock = d),
    close: async () => {
      await app.close();
      await s.h.close();
    },
  };
}
export type SyntheticArea = Awaited<ReturnType<typeof syntheticArea>>;

const promo = (over: Partial<ParsedPromotion>): ParsedPromotion => ({
  promoId: '1', description: 'מבצע', clubId: '0', rewardType: '3', rule: 'unit_price', discountedPrice: 5, discountRate: null, minQty: null, maxQty: null,
  minPurchase: null, maxApplications: null, startsAt: new Date(AREA_NOW.getTime() - 9 * 24 * H), endsAt: new Date(AREA_NOW.getTime() + 20 * 24 * H), barcodes: [], raw: {}, ...over,
});
const PROMOS: ParsedPromotion[] = [
  promo({ promoId: '1', rule: 'unit_price', discountedPrice: 4.9, barcodes: [code(1)] }),
  promo({ promoId: '2', rule: 'bundle', minQty: 2, discountedPrice: 15, barcodes: [code(2), code(3)] }),
  promo({ promoId: '3', rule: 'percent', discountRate: 20, minQty: 1, discountedPrice: null, barcodes: [code(5), code(6), code(7)] }),
  promo({ promoId: '4', rule: 'percent', discountRate: 10, minQty: 1, discountedPrice: null, minPurchase: 100, barcodes: [code(8), code(10)] }),
  promo({ promoId: '5', rule: 'bundle', clubId: '2', rewardType: '1', minQty: 3, discountedPrice: 20, barcodes: [code(11), code(12)] }),
  promo({ promoId: '6', rule: 'unit_price', clubId: '2', discountedPrice: 1.5, barcodes: [code(13)] }),
  promo({ promoId: '7', rule: 'unit_price', discountedPrice: 3, startsAt: new Date(AREA_NOW.getTime() + 2 * 24 * H), barcodes: [code(14)] }), // starts later
  promo({ promoId: '8', rule: 'percent', discountRate: 50, minQty: 2, discountedPrice: null, maxApplications: 1, barcodes: [code(15)] }),
];

/** a basket of `lines` products from a seeded rotating window; quantities 1–3; with `withNobody`, the item no store carries is in it */
export function basketOf(area: SyntheticArea, seed: string, lines: number, withNobody = lines >= 50) {
  const n = area.products.length;
  const start = Math.floor(unit(`b${seed}`) * n);
  const pick = Array.from({ length: lines }, (_, k) => (start + k * 7) % n);
  if (withNobody && !pick.includes(area.nobody)) pick[lines - 1] = area.nobody;
  return [...new Set(pick)].map((i) => ({ productId: area.products[i].id, qty: 1 + Math.floor(unit(`q${seed}:${i}`) * 3) }));
}
