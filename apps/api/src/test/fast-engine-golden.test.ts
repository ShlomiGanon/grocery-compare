import { describe, expect, it } from 'vitest';
import { validateCompareResponse } from '@grocery/shared';
import { buildApp } from '../app';
import { NominatimGeocoder } from '../geocode/geocoder';
import { PackSizeRepository } from '../prices/pack-sizes';
import { filePriceSource } from '../prices/files/compare-source';
import type { PriceRecord } from '../prices/files/price-record';
import { PriceFileRepository } from '../prices/files/repo';
import { URGENCY } from '../providers/priceil/client';
import { envelope } from '../providers/priceil/fake-priceil';
import { NOW, PT, searchProduct, setup } from '../providers/priceil/priceil-test-helpers';
import { straightLineDistance } from '../repos/stores';
import { PromotionRepository, type ParsedPromotion } from '../transparency/repo';

/**
 * Phase 11 Layer 3, stage A: the golden corpus (docs/PHASE11_LAYER3_DESIGN.md section 5, DECISIONS.md D-45). One synthetic area,
 * seeded and fully known locally: 40 stores of five chains from 0.2 to 12 km (PriceIL-cached, one chain from its files, one files
 * chain on fallback, a files store past the 36 h age, a stale PriceIL store, an unlocated store), 60 products (weighted ones, sizes
 * that differ between name-matched items, borrowed prices, one item no store carries), promotions of every Phase 10 rule. 300
 * seeded requests vary basket size, ranking mode, clubs, radius and `now`; each runs the classic path, then the fast path, against
 * the same in-memory database, and the two answers must be identical but for the fields that say how they were produced.
 */
const H = 3_600_000;
const N_PRODUCTS = 60;
const NOBODY = N_PRODUCTS - 1; // listed missing by every store
const code = (i: number) => `72901000${String(i).padStart(5, '0')}`;
const alt = (i: number) => `72911000${String(i).padStart(5, '0')}`; // the item a store sells under a name match
const weighted = (i: number) => i % 9 === 4;
const nameOf = (i: number) => (weighted(i) ? `ירק טרי ${i}` : `מוצר בדיקה ${i} ${[500, 750, 1000][i % 3]} גרם`);
const CHAINS = ['c1', 'c2', 'c3', 'cf', 'cg'] as const; // c1: promotions and a club; cf: served from files; cg: files chain on fallback
const STORES = Array.from({ length: 40 }, (_, k) => ({ id: String(1001 + k), chainId: CHAINS[k % CHAINS.length], km: 0.2 + k * 0.3 }));
const UNLOCATED = { id: '1099', chainId: 'c2' };
const STALE_STORE = '1002'; // c2, 0.5 km: its cache rows are older than PRICE_CACHE_TTL_HOURS
const OLD_FILE_STORE = '1014'; // cf: its file is past the 36 h age, so PriceIL's cached prices serve it
const CLUB = 'c1:2';

/** a deterministic number in [0, 1) per key */
function unit(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}
/** what PriceIL answers for product i at a store (per 100 g when weighted) */
function wire(storeId: string, i: number): { price: number; fallback: null | 'name' | 'chain' } | null {
  const u = unit(`${storeId}:${i}`);
  if (i === NOBODY || u < 0.08) return null;
  const base = weighted(i) ? 0.5 + unit(`p${i}`) * 3 : 3 + unit(`p${i}`) * 40;
  const price = Math.round(base * (0.85 + u * 0.3) * 100) / 100;
  return { price, fallback: u > 0.95 ? 'chain' : u > 0.88 && !weighted(i) ? 'name' : null };
}

function world() {
  const handlers = [
    (c: any) => {
      const m = /^\/products\/(\d+)$/.exec(c.path);
      if (!m) return undefined;
      const k = Number(m[1].slice(8));
      if (m[1] === code(k) && k < N_PRODUCTS) return { json: envelope({ itemCode: m[1], itemName: nameOf(k), isWeighted: weighted(k) }) };
      if (m[1] === alt(k) && k < N_PRODUCTS) return { json: envelope({ itemCode: m[1], itemName: `${nameOf(k)} גדול`, quantity: '1', unitQty: 'קילוגרם' }) };
      return undefined;
    },
    (c: any) => (c.path === '/basket/compare' ? { json: envelope([]) } : undefined),
    (c: any) => {
      if (c.path !== '/basket/total') return undefined;
      const sid = String(c.body.storeId);
      const refs = c.body.barcodes as string[];
      const items: any[] = [];
      const missing: string[] = [];
      for (const r of refs) {
        const i = Number(r.slice(8));
        const w = wire(sid, i);
        if (!w) missing.push(r);
        else items.push({ name: nameOf(i), itemCode: w.fallback === 'name' ? alt(i) : r, price: w.price, fallback: w.fallback });
      }
      return { json: envelope({ storeId: c.body.storeId, storeName: 'x', chain: '', city: null, address: null, total: 1, found: items.length, missing, items }) };
    },
  ];
  return setup({
    handlers,
    rateLimit: 1_000_000, // the area is priced store by store up front
    env: {
      // the classic path never runs out of time here, and the promotion search is bounded by states only (section 3)
      COMPARE_BUDGET_MS: '60000', PROMO_MAX_MILLIS: '600000', PROMO_TOTAL_MILLIS: '600000', PROMO_MAX_STATES: '20000',
      FAST_ENGINE_DEADLINE_MS: '60000', MAX_UNLOCATED_STORES: '3', RATE_LIMIT_MAX: '100000', COMPARE_RATE_LIMIT_MAX: '100000',
    },
  });
}

const promo = (over: Partial<ParsedPromotion>): ParsedPromotion => ({
  promoId: '1', description: 'מבצע', clubId: '0', rewardType: '3', rule: 'unit_price', discountedPrice: 5, discountRate: null, minQty: null, maxQty: null,
  minPurchase: null, maxApplications: null, startsAt: new Date(NOW.getTime() - 9 * 24 * H), endsAt: new Date(NOW.getTime() + 20 * 24 * H), barcodes: [], raw: {}, ...over,
});
const PROMOS: ParsedPromotion[] = [
  promo({ promoId: '1', rule: 'unit_price', discountedPrice: 4.9, barcodes: [code(1)] }),
  promo({ promoId: '2', rule: 'bundle', minQty: 2, discountedPrice: 15, barcodes: [code(2), code(3)] }),
  promo({ promoId: '3', rule: 'percent', discountRate: 20, minQty: 1, discountedPrice: null, barcodes: [code(5), code(6), code(7)] }),
  promo({ promoId: '4', rule: 'percent', discountRate: 10, minQty: 1, discountedPrice: null, minPurchase: 100, barcodes: [code(8), code(10)] }),
  promo({ promoId: '5', rule: 'bundle', clubId: '2', rewardType: '1', minQty: 3, discountedPrice: 20, barcodes: [code(11), code(12)] }),
  promo({ promoId: '6', rule: 'unit_price', clubId: '2', discountedPrice: 1.5, barcodes: [code(13)] }),
  promo({ promoId: '7', rule: 'unit_price', discountedPrice: 3, startsAt: new Date(NOW.getTime() + 2 * 24 * H), barcodes: [code(14)] }), // starts later
  promo({ promoId: '8', rule: 'percent', discountRate: 50, minQty: 2, discountedPrice: null, maxApplications: 1, barcodes: [code(15)] }),
];

let w: Awaited<ReturnType<typeof area>>;
let clock = NOW;

async function area() {
  const s = world();
  const near = (km: number) => ({ lat: PT.lat + km / 111.2, lng: PT.lng });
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
      for (let i = 0; i < N_PRODUCTS; i++) {
        const p = wire(st.id, i);
        if (p && unit(`f${st.id}:${i}`) > 0.1)
          records.push({ barcode: code(i), price: Math.round(p.price * 0.97 * 100) / 100, isWeighted: weighted(i), internalCode: false, name: nameOf(i), manufacturer: null, unitOfMeasure: null, quantity: null, priceUpdatedAtLocal: null });
      }
      const publishedAt = new Date(NOW.getTime() - (st.id === OLD_FILE_STORE ? 50 : 3) * H);
      files.applyFull(files.startRun(chainId, 'full', NOW), { chainId, fileStoreId: st.id, kind: 'PriceFull', fileName: `PriceFull-${st.id}`, publishedAt, hash: st.id, bytes: 1 }, [st.id], records, NOW);
    }
    files.setChainSource(chainId, { servedFrom: chainId === 'cf' ? 'files' : 'priceil', reason: chainId === 'cg' ? 'fitness' : null, passStreak: 2, agreementPassedAt: NOW.toISOString(), pinned: false }, NOW);
  }
  // promotions of c1, current at NOW
  const promotions = new PromotionRepository(s.h.db);
  const c1 = STORES.filter((x) => x.chainId === 'c1').map((x) => x.id);
  await promotions.replaceStoreFile({ chainId: 'c1', fileStoreId: c1[0], storeIds: c1, fileName: 'f', publishedAt: new Date(NOW.getTime() - 5 * H), fetchedAt: NOW, hash: 'h' }, PROMOS, {});
  const packSizes = new PackSizeRepository(s.h.raw);
  const app = await buildApp({
    env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => clock, prices: s.prices,
    clubRegistry: { chains: [{ chainId: 'c1', has_club_data: true, promo_on_top: true, clubs: [{ code: '2', nameHe: 'מועדון c1' }] }] },
    promotions: { repo: promotions, maxAgeHours: 36, chains: new Set(['c1']), chainFailed: () => false },
    priceFiles: { status: () => ({ mode: 'on', chains: [] }), compare: filePriceSource(files, { chains: new Set(['cf', 'cg']), maxAgeHours: 36 }) },
    packSizes,
  });
  const products: Array<{ id: string; nameHe: string; isWeighted: boolean }> = [];
  for (let i = 0; i < N_PRODUCTS; i++) products.push(await searchProduct(app, code(i), nameOf(i).replace(/ גרם$/, ' גרם')));
  // every store priced once, as the background refresh leaves an area: the comparisons below need no source call
  const { priced } = await s.prices.fetcher.sourceProducts(products);
  for (const st of [...STORES, UNLOCATED]) await s.prices.fetcher.fetchStore(st.id, priced, { urgency: { level: URGENCY.BACKGROUND } });
  s.h.raw.prepare('UPDATE price_cache SET fetched_at = ? WHERE store_id = ?').run(new Date(NOW.getTime() - 10 * H).toISOString(), STALE_STORE);
  // one name-matched item's size is known from an earlier lookup
  packSizes.put(alt(17), { value: 1, unit: 'kg' }, NOW);
  return { s, app, products };
}

interface Case { id: number; lines: number; mode: 'cheapest' | 'nearest' | 'balanced'; clubs: boolean; radiusKm: number; at: number; unlocated: boolean }

/** 300 seeded cases over the section 5 grid: every combination of mode, clubs, radius and time for each basket size, sampled */
function corpus(): Case[] {
  const out: Case[] = [];
  const AT = [0, -10 * 24 * H, 21 * 24 * H, 40 * H]; // NOW; before the promotions; after them; past the 36 h file and promotion age
  let id = 0;
  for (const lines of [1, 3, 25, 50])
    for (const mode of ['cheapest', 'nearest', 'balanced'] as const)
      for (const clubs of [false, true])
        for (const radiusKm of [1, 3, 5, 10])
          for (const at of AT) {
            id++;
            if (unit(`case${id}`) < 0.22) continue; // ~300 of 384
            out.push({ id, lines, mode, clubs, radiusKm, at, unlocated: unit(`u${id}`) < 0.3 });
          }
  return out;
}

function basket(c: Case, products: Array<{ id: string }>) {
  // rotating windows, so the corpus touches every product; quantities 1-3; the item nobody carries is in every 50-line basket
  const start = Math.floor(unit(`b${c.id}`) * N_PRODUCTS);
  const pick = Array.from({ length: c.lines }, (_, k) => (start + k * 7) % N_PRODUCTS);
  if (c.lines === 50 && !pick.includes(NOBODY)) pick[49] = NOBODY;
  return [...new Set(pick)].map((i) => ({ productId: products[i].id, qty: 1 + Math.floor(unit(`q${c.id}:${i}`) * 3) }));
}

/** the answer without the fields that say how it was produced */
function strip(body: any) {
  const b = structuredClone(body);
  delete b.meta.sourceCalls;
  delete b.meta.engine;
  delete b.meta.snapshotAgeMs;
  delete b.meta.durationMs;
  return b;
}

function firstDifference(a: unknown, b: unknown, path = '$'): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = firstDifference((a as any)[k], (b as any)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** one case on one path (the setup helper closes the database after each test, so every test builds its own area) */
async function run(c: Case, engine: 'off' | 'on') {
  w.s.env.FAST_ENGINE = engine;
  clock = new Date(NOW.getTime() + c.at);
  const payload = { items: basket(c, w.products), location: PT, radiusKm: c.radiusKm, preferences: { rankingMode: c.mode, clubs: c.clubs ? [CLUB] : [], includeUnlocated: c.unlocated } };
  const res = await w.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
  expect(res.statusCode, `case ${c.id}: ${res.body.slice(0, 600)}`).toBe(200);
  return res.json();
}

describe('fast path golden corpus (Phase 11 Layer 3, stage A)', () => {
  const cases = corpus();

  it('the corpus covers the section 5 grid', () => {
    expect(cases).toHaveLength(300); // seeded: the same 300 every run
    for (const lines of [1, 3, 25, 50]) expect(cases.some((c) => c.lines === lines)).toBe(true);
    expect(new Set(cases.map((c) => `${c.mode}:${c.clubs}:${c.radiusKm}:${c.at}`)).size).toBe(96);
    expect(cases.some((c) => c.unlocated)).toBe(true);
  });

  it('every case: the fast answer equals the classic answer, and asks the source nothing', async () => {
    w = await area();
    let checked = 0;
    let sizeLookups = 0; // the classic path's product-details calls: the fast path answered the same from pack_sizes
    for (const c of cases) {
      const classic = await run(c, 'off');
      const fast = await run(c, 'on');
      expect(classic.meta.engine, `case ${c.id}`).toBe('classic');
      expect(fast.meta.engine, `case ${c.id}`).toBe('fast');
      expect(fast.meta.sourceCalls, `case ${c.id}`).toEqual({ compare: 0, totals: 0, productDetails: 0, networkRequests: 0 });
      expect(validateCompareResponse(fast).ok, `case ${c.id}`).toBe(true);
      const diff = firstDifference(strip(classic), strip(fast));
      expect(diff, `case ${JSON.stringify(c)}`).toBeNull();
      sizeLookups += classic.meta.sourceCalls.productDetails;
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(sizeLookups).toBeGreaterThan(0);
    await w.app.close();
  }, 300_000);

  it('the corpus is not vacuous: it reaches files prices, promotions, club prices, borrowed and name-matched items, missing items, partial and unlocated stores', async () => {
    w = await area();
    const seen = new Set<string>();
    for (const c of cases.filter((x) => x.lines >= 25 && x.radiusKm >= 5)) {
      const r = await run(c, 'on');
      for (const o of [...r.options, ...r.unlocatedOptions]) {
        if (o.priceSource === 'files') seen.add('files');
        if (o.store.id === OLD_FILE_STORE) seen.add(`old file → ${o.priceSource}`);
        if (o.store.chainId === 'cg') seen.add(`fallback chain → ${o.priceSource}`);
        if (!o.complete) seen.add('partial store');
        if (o.missingItems?.length) seen.add('missing items');
        for (const i of o.items) {
          if (i.promo) seen.add(i.promo.clubOnly ? 'club promotion' : 'promotion');
          if (i.priceSource) seen.add(`item ${i.priceSource}`);
          if (i.isStale) seen.add('stale price');
        }
      }
      if (r.unlocatedOptions.length) seen.add('unlocated');
    }
    await w.app.close();
    for (const k of ['files', 'old file → priceil', 'fallback chain → priceil', 'partial store', 'missing items', 'promotion', 'club promotion', 'unlocated', 'item name', 'item chain', 'stale price']) expect([...seen], k).toContain(k);
  }, 120_000);
});
