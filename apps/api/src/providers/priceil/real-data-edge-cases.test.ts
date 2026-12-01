/**
 * Regression tests for discrepancies found by validating the app against the LIVE PriceIL feed and real-world ground truth (Nov 2026).
 * Every case below is a real store record or a real failure; the comment says what was wrong and why.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbHandle } from '../../db/database';
import { GoogleGeocoder, NominatimGeocoder, type Geocoder } from '../../geocode/geocoder';
import { MAX_KM_FROM_CITY_CENTRE, StoreLocator } from '../../geocode/store-locator';
import { chainDiverseOrder, onePerBranch } from '../../compare/service';
import type { PriceProvider, ProviderStore } from '../price-provider';
import { haversineKm, KyselyStoreRepository } from '../../repos/stores';
import { STORE_SYNC_LOGIC_VERSION, StoreSync, SYNC_KEYS } from '../../sync/store-sync';
import { freshDb } from '../../test/context';
import { CityResolver, KNOWN_PLACES, OfficialLocalities, cityAliases } from './cities';
import { groupSize, isNonPhysicalStore, PriceIlProvider } from './priceil-provider';
import { PriceIlClient } from './client';
import { envelope, fakePriceIl } from './fake-priceil';
import { LruCache } from '../../cache/cache';

const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
  vi.unstubAllGlobals();
});

/** a few ordinary stores so the resolver has data-derived cities and postcodes to learn from */
const background = [
  ...Array.from({ length: 6 }, (_, i) => ({ city: 'תל אביב', storeName: `סניף ${i}`, address: `דיזנגוף ${i + 1}`, zipcode: `67${10000 + i}` })),
  ...Array.from({ length: 6 }, (_, i) => ({ city: 'ירושלים', storeName: `סניף י${i}`, address: `יפו ${i + 1}`, zipcode: `93${10000 + i}` })),
  ...Array.from({ length: 3 }, (_, i) => ({ city: 'חשמונאים', storeName: `מרכז ${i}`, address: 'הרמ"א 17', zipcode: `731270${i}` })),
  ...Array.from({ length: 3 }, (_, i) => ({ city: 'נס ציונה', storeName: `נ${i}`, address: 'הפטיש 8', zipcode: `740473${i}` })),
  ...Array.from({ length: 3 }, (_, i) => ({ city: 'נתניה', storeName: `נת${i}`, address: 'הרצל 1', zipcode: `425047${i}` })),
];
const resolverWith = (...extra: Array<Record<string, unknown>>) => new CityResolver([...background, ...extra]);

describe('city resolution against the official CBS locality list', () => {
  it('numeric cities are CBS codes: 469 = קרית עקרון, 3570 = אריאל, 182 = אבן יהודה; 229 is גני תקווה (the old learned guess said גבעת סביון)', () => {
    const r = resolverWith();
    expect(r.resolve({ city: '469', storeName: 'יוניברס קרית עקרון- ביל"ו', address: 'מ.תדיראן,ק.עקרון' })).toBe('קרית עקרון');
    expect(r.resolve({ city: '3570', storeName: 'אריאל', address: 'הבנאי 6' })).toBe('אריאל');
    expect(r.resolve({ city: '182', storeName: 'סופר יודה אבן יהודה', address: 'המיסדים 61' })).toBe('אבן יהודה');
    expect(r.resolve({ city: '229', storeName: 'קרפור סיטי  גבעת סביון (3506)', address: '78 הגליל' })).toBe('גני תקווה');
  });

  it('typos, abbreviations and old names in the city field map to the official locality', () => {
    const r = resolverWith();
    expect(r.resolve({ city: 'כפרורדים' })).toBe('כפר ורדים'); // missing space
    expect(r.resolve({ city: 'גבעז זאב' })).toBe('גבעת זאב'); // one-letter typo
    expect(r.resolve({ city: 'באקה גל-גרביה' })).toBe('באקה אל-גרביה'); // one-letter typo
    expect(r.resolve({ city: 'ראשל"צ' })).toBe('ראשון לציון'); // abbreviation (quotes used to be stripped to "ראשלצ")
    expect(r.resolve({ city: 'גדיידה מכר' })).toBe("ג'דיידה-מכר"); // geresh dropped by the feed
    expect(r.resolve({ city: 'נצרת עילית -  נוף הגליל' })).toBe('נוף הגליל'); // renamed 2019
    expect(r.resolve({ city: 'מעלות' })).toBe('מעלות-תרשיחא'); // unique part of a hyphenated official name
    expect(r.resolve({ city: 'טירת הכרמל' })).toBe('טירת כרמל');
    expect(r.resolve({ city: 'קיבוץ שפיים' })).toBe('שפיים');
    expect(r.resolve({ city: 'קריית חיים' })).toBe('חיפה'); // neighbourhood; "קריית" = "קרית"
  });

  it('look-alikes are NOT forced onto an official locality: a street, a neighbourhood shared by several cities, an ambiguous town', () => {
    const o = new OfficialLocalities();
    expect(o.byName('גורדון')?.name).toBeUndefined(); // Gordon St., Tel Aviv - one letter away from the moshav "ורדון"
    expect(o.byName('רמות')?.name).toBeUndefined(); // Ramot (Jerusalem / Be'er Sheva), not the moshav in the Golan
    expect(o.byName('חצור')?.name).toBeUndefined(); // Hatzor HaGlilit or Hatzor-Ashdod
  });

  it('every alias points at an exact official name', () => {
    const o = new OfficialLocalities();
    for (const [from, to] of Object.entries(cityAliases())) expect(o.byName(to)?.name, `${from} -> ${to}`).toBe(to);
  });

  it('a store with no city is placed by its own postcode when its name names no city (previously such stores were dropped)', () => {
    const r = resolverWith();
    expect(r.resolveDetailed({ city: null, storeName: 'שמגר', address: 'שמגר 16', zipcode: '9310004' })).toEqual({ city: 'ירושלים', source: 'postcode' });
    expect(r.resolve({ city: null, storeName: 'בית ישראל', address: 'בית ישראל 17', zipcode: '93100' })).toBe('ירושלים'); // pre-2013 5-digit postcode
    expect(r.resolve({ city: null, storeName: 'מגדל', address: 'צומת מגדל', zipcode: '0000000' })).toBeNull(); // placeholder postcode
  });

  it("the postcode vetoes a city guessed from the name: 'טיב טעם | חשמונאים 91' with a Tel Aviv postcode is on Hashmonaim STREET", () => {
    const r = resolverWith();
    expect(r.resolveDetailed({ city: null, storeName: 'חשמונאים 91', address: 'חשמונאים 91', zipcode: '6713308' })).toEqual({ city: 'תל אביב - יפו', source: 'postcode' });
    expect(r.resolve({ city: null, storeName: 'חשמונאים /הרמא 17, שירה מרקט', address: 'הרמ"א 17', zipcode: '7312700' })).toBe('חשמונאים');
  });

  it('an explicit city field is never overridden by a postcode (feeds carry the odd wrong postcode: Ness Ziona with a Netanya one)', () => {
    const r = resolverWith();
    expect(r.resolve({ city: 'נס ציונה', storeName: 'יוניברס נס ציונה', address: 'הפטיש 8', zipcode: '4250475' })).toBe('נס ציונה');
  });

  it('abbreviations inside a store name place it ("פ\\"ת - הקניון הגדול", "אקספרס ת\\"א- פלורנטין")', () => {
    const r = resolverWith();
    expect(r.resolve({ city: null, storeName: 'פ"ת - הקניון הגדול', address: "זאב ז'בוטינסקי 72" })).toBe('פתח תקווה');
    expect(r.resolve({ city: null, storeName: 'אקספרס ת"א- פלורנטין', address: 'פלורנטין 27' })).toBe('תל אביב - יפו');
  });

  it('official centres are the real towns, not same-named streets (the old geocodes were 35-140 km off)', () => {
    const r = resolverWith();
    const real: Array<[string, { lat: number; lng: number }]> = [
      ['אבן יהודה', { lat: 32.27, lng: 34.887 }], // was geocoded to a street in Jerusalem (63 km)
      ['מעלות-תרשיחא', { lat: 33.016, lng: 35.271 }], // was in Jerusalem (140 km)
      ['אריאל', { lat: 32.106, lng: 35.188 }], // was "Ariel" street in Jerusalem (35 km)
      ['פרדס חנה-כרכור', { lat: 32.471, lng: 34.968 }], // "כרכור" was in the Negev (126 km)
      ['מודיעין עילית', { lat: 31.933, lng: 35.043 }], // could not be geocoded at all
    ];
    for (const [city, p] of real) expect(haversineKm(r.centre(city)!, p), city).toBeLessThan(3);
  });
});

describe('non-physical feed records', () => {
  it('online-only, picking/dark stores and head offices are not branches; ordinary stores with junk in the address are', () => {
    expect(isNonPhysicalStore({ storeType: 2, storeName: 'שופרסל ONLINE', address: 'WWW.SHUFERSAL.CO.IL' })).toBe(true);
    expect(isNonPhysicalStore({ storeType: 2, storeName: 'וולט מרקט | מודיעין', address: 'מתתיהו הכהן 1 מודיעין' })).toBe(true); // dark store
    expect(isNonPhysicalStore({ storeType: 0, storeName: '90 מרלוג-מרכז רשת', address: null })).toBe(true);
    expect(isNonPhysicalStore({ storeType: null, storeName: '@ יהלומים ביתן (9032)', address: 'https://www.ybitan.co.il' })).toBe(true);
    expect(isNonPhysicalStore({ storeType: null, storeName: 'אונליין - כפר סבא', address: null })).toBe(true);
    expect(isNonPhysicalStore({ storeType: null, storeName: 'סניף קליק וסע', address: null })).toBe(true);
    expect(isNonPhysicalStore({ storeType: null, storeName: '58 סניף אורגים- ב"ש', address: 'האורגים http://ww 1' })).toBe(false);
    expect(isNonPhysicalStore({ storeType: 3, storeName: 'קולינריק חורב', address: 'חורב 15 | www.kulinarik.co.il/|' })).toBe(false);
    expect(isNonPhysicalStore({ storeType: 1, storeName: 'כל בו חצי חינם כישור', address: 'כישור 22' })).toBe(false);
  });
});

describe('pack size of a product group (PriceIL groups mix pack sizes under one name)', () => {
  const p = (itemCode: string, quantity: string | null, unitQty: string | null) => ({ itemCode, itemName: 'x', quantity, unitQty, unitOfMeasure: null, qtyInPackage: null });
  it('group 14758 "קוקה קולה" (can, 12-pack 3.96 l, 3 unknown) has NO size: it made a 0.5 l bottle at ₪6.90 cost ₪54.65', () => {
    expect(groupSize({ name: 'קוקה קולה', products: [p('5449000000439', null, null), p('7290000658216', '3.960', 'ליטר'), p('761742147544', '0.000', 'ליטרים'), p('049000561630', null, null)] })).toBeNull();
  });
  it('a size in the group name wins when no member contradicts it; members that disagree make it unknown', () => {
    expect(groupSize({ name: "חלב תנובה 3% מהדרין 2 ל' בכד", products: [p('1', null, null)] })).toEqual({ value: 2, unit: 'l' });
    expect(groupSize({ name: 'קולה 1.5 ליטר', products: [p('1', '1.5', 'ליטר'), p('2', '330', 'מ"ל')] })).toBeNull();
  });
  it('members that all agree give the size', () => {
    expect(groupSize({ name: 'לחם אחיד פרוס', products: [p('1', '750', 'גרם'), p('2', '0.75', 'קג')] })).toEqual({ value: 0.75, unit: 'kg' });
  });
});

describe('geocoding towns, including Judea and Samaria', () => {
  it('Nominatim is asked for il AND ps (OpenStreetMap files West Bank towns under "ps") and city queries keep settlements only', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify([
        { display_name: 'אריאל, ירושלים', lat: '31.79', lon: '35.20', addresstype: 'residential' }, // a street called Ariel in Jerusalem
        { display_name: 'אריאל', lat: '32.106', lon: '35.185', addresstype: 'town' },
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const g = new NominatimGeocoder('https://nominatim.example');
    const town = await g.search('אריאל', { settlement: true });
    expect(new URL(urls[0]).searchParams.get('countrycodes')).toBe('il,ps');
    expect(town.map((x) => x.location)).toEqual([{ lat: 32.106, lng: 35.185 }]);
    expect((await g.search('הבנאי 3, אריאל')).length).toBe(2); // an address query keeps every result
  });

  it('Google: settlement-only city queries, no country filter that would hide the West Bank (results are still bounded to IL_BOUNDS)', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ status: 'OK', results: [{ formatted_address: 'route', types: ['route'], geometry: { location: { lat: 1, lng: 1 } } }, { formatted_address: 'Ariel', types: ['locality', 'political'], geometry: { location: { lat: 32.1, lng: 35.18 } } }] }), { status: 200 });
    });
    const res = await new GoogleGeocoder('k').search('אריאל', { settlement: true });
    expect(res.map((r) => r.label)).toEqual(['Ariel']);
    expect(new URL(urls[0]).searchParams.has('components')).toBe(false);
  });
});

/* ---------------------------------------------- store sync with official centres ---------------------------------------------- */

const EVEN_YEHUDA = { lat: 32.27002, lng: 34.88743 };
const JERUSALEM_STREET = { lat: 31.7815, lng: 35.2179 }; // what free-text geocoding of "אבן יהודה" returned

function syncSetup(list: ProviderStore[], centres: Map<string, { lat: number; lng: number }>, answers: Record<string, { lat: number; lng: number }> = {}) {
  const h = freshDb();
  handles.push(h);
  const queries: Array<{ q: string; settlement: boolean }> = [];
  const geo: Geocoder = {
    async search(q, o) {
      queries.push({ q, settlement: !!o?.settlement });
      const hit = answers[q];
      return hit ? [{ label: q, location: hit }] : [];
    },
  };
  const provider = {
    name: 'priceil', listChains: async () => [{ id: 'c', nameHe: 'רשת' }, { id: 'd', nameHe: 'רשת ב' }], listStores: async () => list, cityCentres: async () => centres,
    listClubs: async () => [], listCatalog: async () => [], getPrices: async () => [], getPromotions: async () => [],
  } as unknown as PriceProvider;
  const stores = new KyselyStoreRepository(h.db);
  const locator = new StoreLocator(h.db, geo, { source: 'nominatim', minIntervalMs: 0, sleep: async () => {} });
  const sync = new StoreSync(provider, stores, locator, { intervalHours: 24, geocode: 'address', initialIntervalMs: 0, periodicIntervalMs: 0, autoAddressPass: false });
  return { h, stores, locator, sync, queries };
}
const st = (id: string, city: string, address = '', chainId = 'c'): ProviderStore => ({ id, chainId, name: `s${id}`, address, city, lat: null, lng: null });

describe('store placement on the real-data path', () => {
  it('a town with an official centre is placed there without geocoding its name (no more "אבן יהודה" in Jerusalem)', async () => {
    const t = syncSetup([st('1638', 'אבן יהודה')], new Map([['אבן יהודה', EVEN_YEHUDA]]), { 'אבן יהודה': JERUSALEM_STREET });
    await t.sync.run();
    const near = await t.stores.near(EVEN_YEHUDA.lat, EVEN_YEHUDA.lng, 3, 10);
    expect(near.map((s) => s.id)).toEqual(['1638']);
    expect(await t.stores.near(JERUSALEM_STREET.lat, JERUSALEM_STREET.lng, 10, 10)).toEqual([]);
    expect(t.queries.filter((q) => !q.q.includes(','))).toEqual([]); // the city name was never geocoded
  });

  it('a city without an official centre is geocoded as a settlement only', async () => {
    const t = syncSetup([st('1', 'צמח')], new Map(), { 'צמח': { lat: 32.705, lng: 35.585 } });
    await t.sync.run();
    expect(t.queries).toEqual([{ q: 'צמח', settlement: true }]);
  });

  it('an address geocode in another town (a same-named street) is rejected against the official centre', async () => {
    expect(MAX_KM_FROM_CITY_CENTRE).toBe(12);
    const far = { lat: EVEN_YEHUDA.lat - 0.15, lng: EVEN_YEHUDA.lng }; // ~16.7 km south: accepted by the old 20 km rule
    const t = syncSetup([st('1', 'אבן יהודה', 'המיסדים 61')], new Map([['אבן יהודה', EVEN_YEHUDA]]), { 'המיסדים 61, אבן יהודה': far });
    await t.sync.run();
    await t.sync.addressPass();
    const [s] = await t.stores.near(EVEN_YEHUDA.lat, EVEN_YEHUDA.lng, 3, 10);
    expect(s).toMatchObject({ id: '1', locationPrecision: 'city' });
  });

  it('plausibility depends on the size of the locality: 10.7 km is another town for Yavne but a neighbourhood of Jerusalem', async () => {
    const YAVNE = { lat: 31.88333, lng: 34.73333 };
    const JLM = { lat: 31.7767, lng: 35.2342 };
    const km = (p: { lat: number; lng: number }, k: number) => ({ lat: p.lat - k / 111.2, lng: p.lng });
    const t = syncSetup(
      [st('238', 'יבנה', 'האגוז 2'), st('431', 'יבנה', 'הקישון 9'), st('9', 'ירושלים', 'קרית הדסה 1')],
      new Map([['יבנה', YAVNE], ['ירושלים', JLM]]),
      { 'האגוז 2, יבנה': km(YAVNE, 10.7), 'הקישון 9, יבנה': km(YAVNE, 0.5), 'קרית הדסה 1, ירושלים': km(JLM, 9.8) },
    );
    await t.sync.run();
    await t.sync.addressPass();
    const prec = async (p: { lat: number; lng: number }) => Object.fromEntries((await t.stores.near(p.lat, p.lng, 15, 50)).map((s) => [s.id, s.locationPrecision]));
    expect(await prec(YAVNE)).toMatchObject({ '238': 'city', '431': 'address' }); // the 10.7 km "האגוז 2" is a same-named street elsewhere
    expect((await prec(JLM))['9']).toBe('address'); // Hadassah Ein Kerem really is ~10 km from the centre
  });

  it('a database placed by an older version of the logic is re-synced on the next start, not after the 24 h interval', async () => {
    const t = syncSetup([st('1', 'אבן יהודה')], new Map([['אבן יהודה', EVEN_YEHUDA]]));
    await t.sync.run();
    await t.stores.setState(`${SYNC_KEYS.passDone}:priceil`, '2026-11-01T00:00:00Z'); // a finished address pass
    expect(await t.sync.isDue()).toBe(false);
    await t.sync.run(); // same logic version: the finished pass stays finished (recurring pace)
    expect(await t.stores.getState(`${SYNC_KEYS.passDone}:priceil`)).not.toBeNull();
    await t.stores.setState(`${SYNC_KEYS.logic}:priceil`, '1');
    expect(await t.sync.isDue()).toBe(true);
    expect(STORE_SYNC_LOGIC_VERSION).not.toBe('1');
    await t.sync.run(); // the re-sync after a logic change restarts the address pass as a one-time bulk job
    expect(await t.stores.getState(`${SYNC_KEYS.passDone}:priceil`)).toBeNull();
  });
});

describe('radius boundary (inclusive, every direction)', () => {
  it('a store just inside the radius is found and one just outside is not, north, south, east and west', async () => {
    const h = freshDb();
    handles.push(h);
    const repo = new KyselyStoreRepository(h.db);
    const c = { lat: 31.7767, lng: 35.2342 };
    const kmLat = 1 / 111.2;
    const kmLng = 1 / (111.32 * Math.cos((c.lat * Math.PI) / 180));
    const at = (id: string, dLatKm: number, dLngKm: number) => ({ id, chainId: 'c', name: id, address: '', city: 'ירושלים', lat: c.lat + dLatKm * kmLat, lng: c.lng + dLngKm * kmLng, precision: 'address' as const, addressKey: null });
    await repo.upsertStores([{ id: 'c', nameHe: 'רשת' }], [at('N-in', 4.97, 0), at('N-out', 5.05, 0), at('S-in', -4.97, 0), at('S-out', -5.05, 0), at('E-in', 0, 4.97), at('E-out', 0, 5.05), at('W-in', 0, -4.97), at('W-out', 0, -5.05)]);
    const ids = (await repo.near(c.lat, c.lng, 5, 100)).map((s) => s.id).sort();
    expect(ids).toEqual(['E-in', 'N-in', 'S-in', 'W-in']);
  });
});

describe('basket-API candidate order: every chain competes', () => {
  it("each chain's best branch is asked before any chain's second branch (the chains /basket/compare cannot see used to be never priced)", () => {
    const c = (id: string, chainId: string, missing: number, cost: number, km: number) => ({ s: { id, chainId, distanceKm: km }, missing, cost });
    const order = chainDiverseOrder([
      // Shufersal: listed by compare (exact barcodes), complete-looking and many branches
      c('sh1', 'shufersal', 0, 20, 1), c('sh2', 'shufersal', 0, 21, 1.2), c('sh3', 'shufersal', 0, 22, 2), c('sh4', 'shufersal', 0, 23, 2.5), c('sh5', 'shufersal', 0, 24, 3),
      // Rami Levy / Osher Ad: not in compare at all (their shelves carry other barcodes) -> missing = basket size, cost unknown
      c('rl2', 'rami', 3, Infinity, 2.8), c('rl1', 'rami', 3, Infinity, 1.5), c('oa1', 'osher', 3, Infinity, 2.2),
    ]);
    expect(order.slice(0, 3).map((x) => x.s.id)).toEqual(['sh1', 'rl1', 'oa1']); // one per chain, best first; nearest unlisted branch per chain
    expect(order.map((x) => x.s.id)).toEqual(['sh1', 'rl1', 'oa1', 'sh2', 'rl2', 'sh3', 'sh4', 'sh5']);
  });
});

describe('duplicate branch records in the feed', () => {
  it('one candidate per physical branch; the copy that compare prices wins (Carrefour Even Yehuda is listed as 1638 and 251992)', () => {
    const c = (id: string, name: string, city: string, missing: number, cost: number, chainId = 'carrefour') => ({ s: { id, chainId, name, city, address: '', distanceKm: 1 }, missing, cost });
    const out = onePerBranch([
      c('251992', 'קרפור סיטי  אבן יהודה (2180)', 'אבן יהודה', 3, Infinity), // newer record, not in compare (no prices)
      c('1638', 'קרפור סיטי אבן יהודה (2180)', 'אבן יהודה', 0, 30), // older record, priced
      c('700', 'קרפור מרקט נתניה', 'נתניה', 0, 25),
      // "BE אריאל" twice: once with an address, once without one; both priced the same -> still one branch
      c('1001', 'BE אריאל', 'אריאל', 0, 17.2, 'shufersal'), c('1002', 'BE אריאל', 'אריאל', 0, 17.2, 'shufersal'),
      c('1003', 'BE אריאל', 'רחובות', 0, 17.2, 'shufersal'), // same name in another town is another branch
    ]);
    expect(out.map((x) => x.s.id)).toEqual(['1638', '700', '1001', '1003']);
  });
});

describe('chain 7290455000004 (ח. כהן, Netivot/Sderot): no chain name, no address and no city in the feed', () => {
  // the five real records (Nov 2026); addresses from the StoreNext EDI branch directory
  const rec = (id: number, storeId: string, storeName: string, storeType: number | null) => ({ id, chainId: '7290455000004', storeId, storeName, storeType, subchainName: null, address: null, city: null, zipcode: null, latitude: null, longitude: null, chain: { chainId: '7290455000004', chainName: '' } });
  it('gets its chain name and is placed in Netivot / Sderot; the click-and-collect record is skipped', async () => {
    const wire = [rec(111, '1', 'המלאכה', 1), rec(112, '45', 'סניף מערב נתיבות', 1), rec(113, '65', 'סניף מול שדרות', null), rec(114, '75', 'סניף רימון', null), rec(226877, '35', 'סניף קליק וסע', null)];
    const fake = fakePriceIl([
      (c) => (c.path === '/stores/chains' ? { json: envelope([{ chainId: '7290455000004', chainName: '' }]) } : undefined),
      (c) => (c.path === '/stores' ? { json: envelope({ items: c.query.page === '1' ? wire : [], total: wire.length, page: 1, limit: 1000 }) } : undefined),
    ]);
    const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 1, fetchImpl: fake.fetchImpl, sleep: async () => {}, cache: new LruCache() });
    const provider = new PriceIlProvider({ client, ttl: { search: 1, groups: 1, basket: 1 } });
    expect(await provider.listChains()).toEqual([{ id: '7290455000004', nameHe: 'ח. כהן' }]);
    const stores = await provider.listStores();
    expect(stores.map((s) => [s.id, s.city, s.address])).toEqual([
      ['111', 'נתיבות', 'בעלי המלאכה'],
      ['112', 'נתיבות', 'גני טל 1'],
      ['113', 'שדרות', 'מנחם בגין'],
      ['114', 'נתיבות', 'הרימון'],
    ]);
    expect([...(await provider.cityCentres()).keys()].sort()).toEqual(['נתיבות', 'שדרות']);
  });
});

describe('a city field that is not an official locality (a street, a mall, a junction, a regional council)', () => {
  // real records, Nov 2026; each was geocoded far from where the store is
  const rec = (storeName: string, address: string, city: string) => ({ storeName, address, city, zipcode: null });
  const cases: Array<[ReturnType<typeof rec>, string]> = [
    [rec('סופר-פארם גורדון', 'גורדון תל-אביב', 'גורדון'), 'תל אביב - יפו'], // was placed near Herzliya
    [rec('סופר-פארם גבעת טל', 'משה דיין 2 גבעת-טל ראש העין', 'גבעת טל'), 'ראש העין'],
    [rec('סופר-פארם בילו סנטר', 'צומת בילו , רחובות', 'צומת בילו'), 'רחובות'],
    [rec('אקספרס אלקנה', 'אלנקווה', 'אלנקווה'), 'אלקנה'], // the field is a typo; the name says it
  ];
  // as in the live feed, other stores have these cities in their city field (only cities seen in the feed are looked for in names)
  const feed = ['תל אביב', 'תל-אביב', 'תל אביב - יפו', 'ראש העין', 'רחובות', 'אלקנה'].map((city) => rec('x', 'x', city));
  it.each(cases)('an official city named in the store name/address wins: %o -> %s', (store, city) => {
    expect(new CityResolver([...feed, store], undefined, null).resolve(store)).toBe(city);
  });

  it('known places get a verified centre instead of a free-text geocode (Tzemach was placed near Jerusalem, 105 km off)', () => {
    const tzemach = rec('סופר-פארם מול כנרת צמח', 'מתחם מול כנרת - צמח', 'צמח');
    const park = rec('סופר-פארם פארק תעשיות עמק חפר', "רח' האקליפטוס 1", 'עמק-חפר');
    const r = new CityResolver([tzemach, park], undefined, null);
    expect(r.resolve(tzemach)).toBe('צמח');
    expect(r.centre('צמח')).toEqual(KNOWN_PLACES['צמח']);
    expect(r.resolve(park)).toBe('פארק תעשיות עמק חפר'); // not the whole regional council
    expect(haversineKm(r.centre('פארק תעשיות עמק חפר')!, { lat: 32.3516, lng: 34.9959 })).toBeGreaterThan(6); // the old geocode is now implausible
  });

  it('an ambiguous name stays as given (Ramot: a Jerusalem neighbourhood and a Golan moshav)', () => {
    const ramot = rec("רמות ב'", 'צונדק 109', 'רמות');
    expect(new CityResolver([ramot], undefined, null).resolve(ramot)).toBe('רמות');
  });
});
