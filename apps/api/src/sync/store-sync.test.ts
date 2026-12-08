import { afterEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env';
import type { DbHandle } from '../db/database';
import { addressKey } from '../geocode/address';
import { chooseStoreGeocoder } from '../geocode/choose';
import type { Geocoder } from '../geocode/geocoder';
import { MAX_KM_FROM_CITY_CENTRE, StoreLocator } from '../geocode/store-locator';
import type { PriceProvider, ProviderStore } from '../providers/price-provider';
import { KyselyStoreRepository } from '../repos/stores';
import { createTestContext, freshDb } from '../test/context';
import { StoreSync } from './store-sync';

const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

const PT = { lat: 32.0889, lng: 34.8864 };
const STREETS = ['הרצל', 'ביאליק', 'ויצמן', 'סוקולוב', 'רוטשילד', 'אחד העם'];
const HAIFA = { lat: 32.794, lng: 34.9896 };
const at = (p: { lat: number; lng: number }, km: number) => ({ lat: p.lat + km / 111.2, lng: p.lng });

/** a geocoder that answers from a table (substring match on the query) and records every query */
function fakeGeocoder(table: Array<[string | RegExp, { lat: number; lng: number } | 'error']>) {
  const queries: string[] = [];
  const g: Geocoder = {
    async search(q: string) {
      queries.push(q);
      const hit = table.find(([needle]) => (typeof needle === 'string' ? q === needle : needle.test(q)));
      if (hit?.[1] === 'error') throw new Error('boom');
      return hit ? [{ label: 'x', location: hit[1] as { lat: number; lng: number } }] : [];
    },
  };
  return { g, queries };
}

const store = (id: string, address: string, city: string, over: Partial<ProviderStore> = {}): ProviderStore => ({ id, chainId: 'c', name: `store ${id}`, address, city, lat: null, lng: null, ...over });
const fakeProvider = (list: () => ProviderStore[]): PriceProvider =>
  ({ name: 'fake', listChains: async () => [{ id: 'c', nameHe: 'רשת' }], listStores: async () => list(), listClubs: async () => [], listCatalog: async () => [], getPrices: async () => [], getPromotions: async () => [] }) as PriceProvider;

function setup(table: Parameters<typeof fakeGeocoder>[0], list: () => ProviderStore[], opts: { geocode?: 'address' | 'city' | 'off'; sleeps?: number[] } = {}) {
  const h = freshDb();
  handles.push(h);
  const geo = fakeGeocoder(table);
  const stores = new KyselyStoreRepository(h.db);
  const sleeps = opts.sleeps ?? [];
  let clock = 1_000_000;
  const locator = new StoreLocator(h.db, geo.g, { source: 'nominatim', minIntervalMs: 1100, sleep: async (ms) => { sleeps.push(ms); clock += ms; }, now: () => clock });
  const sync = new StoreSync(fakeProvider(list), stores, locator, { intervalHours: 24, geocode: opts.geocode ?? 'address', initialIntervalMs: 1100, periodicIntervalMs: 15_000, autoAddressPass: false });
  return { h, geo, stores, locator, sync, sleeps };
}

describe('addressKey', () => {
  it('normalizes spelling variants to one key and rejects non-addresses', () => {
    const k = addressKey("רח' ז'בוטינסקי 72", 'פתח תקוה');
    expect(k).toBe(addressKey('ז׳בוטינסקי  72', 'פתח  תקוה'));
    expect(k).toBe(addressKey('רחוב זבוטינסקי 72,', 'פתח-תקוה'));
    expect(addressKey('פתח תקוה', 'פתח תקוה')).toBeNull(); // the "address" is the city
    expect(addressKey('פתח תקווה', 'פתח תקוה')).toBeNull(); // spelling variant of the city
    expect(addressKey('', 'חיפה')).toBeNull();
    expect(addressKey('12', 'חיפה')).toBeNull();
    expect(addressKey(null, null)).toBeNull();
    expect(addressKey('הרצל 1', 'חיפה')).not.toBe(addressKey('הרצל 1', 'חולון')); // same street, other city
    // house number first (7% of the live feed): same key as "street number"
    expect(addressKey('1 הנשיא', 'דימונה')).toBe(addressKey('הנשיא 1', 'דימונה'));
    expect(addressKey("1 רח' הרצל", 'אשדוד')).toBe(addressKey('הרצל 1', 'אשדוד'));
  });
});

describe('StoreLocator (cache + safety + pacing)', () => {
  it('caches found and not-found results: an address or city is geocoded exactly once', async () => {
    const { locator, geo } = setup([['הרצל 1, פתח תקוה', at(PT, 1)], ['פתח תקוה', PT]], () => []);
    const key = addressKey('הרצל 1', 'פתח תקוה')!;
    expect(await locator.locateAddress(key, 'הרצל 1', 'פתח תקוה')).toMatchObject({ status: 'found' });
    expect(await locator.locateAddress(key, 'הרצל 1', 'פתח תקוה')).toMatchObject({ status: 'found' });
    expect(geo.queries).toEqual(['הרצל 1, פתח תקוה']);
    expect(await locator.locateAddress('nowhere 1, x', 'nowhere 1', 'x')).toEqual({ status: 'none' });
    expect(await locator.locateAddress('nowhere 1, x', 'nowhere 1', 'x')).toEqual({ status: 'none' });
    expect(geo.queries).toHaveLength(2);
    await locator.locateCity('פתח תקוה');
    await locator.locateCity('פתח תקוה');
    expect(geo.queries).toHaveLength(3);
    expect(locator.stats).toMatchObject({ network: 3, cacheHits: 3 });
  });

  it('rejects results outside Israel and results too far from the city centre (wrong-town homonyms), caching the rejection', async () => {
    const { locator, geo } = setup([['הרצל 1, חיפה', at(HAIFA, 0.5)], ['דיזנגוף 5, חיפה', { lat: 48.8, lng: 2.3 }], ['הרצל 9, חיפה', at(PT, 0)]], () => []);
    const near = await locator.locateAddress('k1', 'הרצל 1', 'חיפה', HAIFA);
    expect(near.status).toBe('found');
    expect((await locator.locateAddress('k2', 'דיזנגוף 5', 'חיפה', HAIFA)).status).toBe('none'); // Paris
    const far = await locator.locateAddress('k3', 'הרצל 9', 'חיפה', HAIFA); // Petah Tikva is ~80 km from Haifa
    expect(far.status).toBe('none');
    expect(MAX_KM_FROM_CITY_CENTRE).toBe(12); // 20 let a same-named street 17-19 km away pass as an Ashkelon / Kfar Saba address
    await locator.locateAddress('k3', 'הרצל 9', 'חיפה', HAIFA);
    expect(geo.queries).toHaveLength(3); // the rejection is cached too
  });

  it('a network error is not cached (retried later) and does not throw', async () => {
    const { locator, geo } = setup([['x', 'error']], () => []);
    expect(await locator.locateCity('x')).toEqual({ status: 'error' });
    expect(await locator.locateCity('x')).toEqual({ status: 'error' });
    expect(geo.queries).toHaveLength(2);
  });

  it('spaces network geocodes by the minimum interval (Nominatim: 1 request/s) and never for cache hits', async () => {
    const sleeps: number[] = [];
    const { locator } = setup([['a', PT], ['b', PT], ['c', PT]], () => [], { sleeps });
    await locator.locateCity('a');
    await locator.locateCity('b');
    await locator.locateCity('c');
    await locator.locateCity('a'); // cache hit
    expect(sleeps.length).toBe(2); // first call needs no wait, the next two wait the full interval
    expect(sleeps.every((ms) => ms === 1100)).toBe(true);
  });
});

describe('StoreSync: placement, background address geocoding, caching, overrides', () => {
  const list = () => [
    store('1', 'הרצל 1', 'פתח תקוה'),
    store('2', 'ז׳בוטינסקי 72', 'פתח תקוה'),
    store('3', 'פתח תקוה', 'פתח תקוה'), // the "address" is just the city: city level
    store('4', 'שדרות 5', ''), // no usable city: skipped
    store('5', 'x', 'חיפה', { lat: 32.8, lng: 34.99, precision: 'exact' }), // coordinates delivered: never geocoded
  ];
  const table: Parameters<typeof fakeGeocoder>[0] = [['הרצל 1, פתח תקוה', at(PT, 1)], ["ז'בוטינסקי 72, פתח תקוה", at(PT, 2)], ['פתח תקוה', PT], ['חיפה', HAIFA]];

  it('phase A places stores at city level and marks the data ready; the background pass then refines to address level', async () => {
    const t = setup(table, list);
    expect(t.sync.status()).toMatchObject({ ready: false, storeCount: 0 });
    await t.sync.run();
    expect(t.sync.status().ready).toBe(true);
    let counts = await t.stores.precisionCounts();
    expect(counts.exact).toBe(1);
    expect(counts.city).toBeGreaterThanOrEqual(2);
    expect(await t.stores.count()).toBe(5); // store 4 has no usable city: KEPT with no location
    expect(counts.unknown).toBe(1);
    expect((await t.stores.near(PT.lat, PT.lng, 25_000, 100)).some((s) => s.id === '4')).toBe(false); // never in a radius search
    expect((await t.stores.unlocatedOfChains(['c'], 10)).map((s) => [s.id, s.location, s.distanceKm, s.locationPrecision])).toEqual([['4', null, null, 'unknown']]);

    const pass = await t.sync.addressPass();
    expect(pass).toMatchObject({ geocoded: 2, found: 2, errors: 0 });
    counts = await t.stores.precisionCounts();
    expect(counts).toMatchObject({ exact: 1, address: 2, city: 1, unknown: 1 }); // 1 and 2 at address level, 3 (city-only address) stays at city level
    const near = await t.stores.near(PT.lat, PT.lng, 5, 10);
    const byId = new Map(near.map((s) => [s.id, s]));
    expect(byId.get('1')!.locationPrecision).toBe('address');
    expect(byId.get('1')!.distanceKm).toBeCloseTo(1, 1);
    expect(byId.get('2')!.distanceKm).toBeCloseTo(2, 1);
    expect(byId.get('3')!.locationPrecision).toBe('city');
    expect(byId.get('3')!.distanceKm).toBeCloseTo(0, 1);
  });

  it('later syncs never redo existing geocodes; only a new or changed address costs a request', async () => {
    let current = list();
    const t = setup(table, () => current);
    await t.sync.run();
    await t.sync.addressPass();
    const first = t.geo.queries.length;
    expect(first).toBe(3); // the city once + two street addresses (the exact-coordinate store and the city-only address cost nothing)
    await t.sync.run();
    await t.sync.addressPass();
    expect(t.geo.queries.length).toBe(first); // nothing was geocoded again

    current = [...current.map((s) => (s.id === '2' ? { ...s, address: 'ביאליק 3' } : s)), store('6', 'ויצמן 9', 'פתח תקוה')];
    const more = fakeGeocoder([]); // unknown addresses: not found -> they stay at city level
    (t.locator as any).geocoder = more.g;
    await t.sync.run();
    await t.sync.addressPass();
    expect(more.queries.sort()).toEqual(['ביאליק 3, פתח תקוה', 'ויצמן 9, פתח תקוה']); // exactly the changed + the new address
    await t.sync.run();
    await t.sync.addressPass();
    expect(more.queries).toHaveLength(2); // the "not found" results are cached as well
    expect((await t.stores.near(PT.lat, PT.lng, 5, 10)).find((s) => s.id === '2')!.locationPrecision).toBe('city'); // fell back to the city centre
  });

  it('address geocode failing falls back to the city centre; stores keep their city-level location', async () => {
    const t = setup([['פתח תקוה', PT]], list); // the street addresses are unknown to the geocoder
    await t.sync.run();
    const pass = await t.sync.addressPass();
    expect(pass).toMatchObject({ found: 0, errors: 0 });
    const counts = await t.stores.precisionCounts();
    expect(counts.address).toBeUndefined();
    expect(counts.city).toBe(3);
  });

  it('a manual override wins over every source and survives later syncs', async () => {
    const t = setup(table, list);
    await t.sync.run();
    await t.sync.addressPass();
    const spot = at(PT, 0.3);
    await t.stores.setOverride('1', spot.lat, spot.lng, 'geocoder put it on the wrong street');
    let s1 = (await t.stores.near(PT.lat, PT.lng, 5, 10)).find((s) => s.id === '1')!;
    expect(s1).toMatchObject({ locationPrecision: 'manual' });
    expect(s1.location.lat).toBeCloseTo(spot.lat, 6);
    await t.sync.run(); // a full re-sync does not undo it
    await t.sync.addressPass();
    s1 = (await t.stores.near(PT.lat, PT.lng, 5, 10)).find((s) => s.id === '1')!;
    expect(s1.locationPrecision).toBe('manual');
    expect(s1.location.lat).toBeCloseTo(spot.lat, 6);
    await t.stores.clearOverride('1');
    await t.sync.run();
    expect((await t.stores.near(PT.lat, PT.lng, 5, 10)).find((s) => s.id === '1')!.locationPrecision).toBe('address'); // back to the geocoded address
  });

  it('prioritized stores (around a user who just asked for a comparison) are geocoded first', async () => {
    const many = () => Array.from({ length: 6 }, (_, i) => store(String(i + 1), `${STREETS[i]} 1`, 'פתח תקוה'));
    const t = setup([['פתח תקוה', PT], [/^[^,]+ 1, פתח תקוה$/, at(PT, 1)]], many);
    await t.sync.run();
    t.geo.queries.length = 0;
    t.sync.prioritize(['5', '3']);
    await t.sync.addressPass();
    expect(t.geo.queries.slice(0, 2).sort()).toEqual([`${STREETS[2]} 1, פתח תקוה`, `${STREETS[4]} 1, פתח תקוה`].sort());
    expect(t.geo.queries).toHaveLength(6);
  });

  it('background progress is reported while the address pass runs, and cleared afterwards', async () => {
    const many = () => Array.from({ length: 4 }, (_, i) => store(String(i + 1), `${STREETS[i]} 1`, 'פתח תקוה'));
    const t = setup([['פתח תקוה', PT], [/^[^,]+ 1, פתח תקוה$/, at(PT, 1)]], many);
    await t.sync.run();
    const seen: Array<{ done: number; total: number } | null> = [];
    const orig = t.geo.g.search.bind(t.geo.g);
    t.geo.g.search = async (q: string) => (seen.push(t.sync.status().geocoding), orig(q));
    await t.sync.addressPass();
    expect(seen.length).toBe(4);
    expect(seen.every((s) => s && s.total === 4)).toBe(true);
    expect(seen.map((s) => s!.done)).toEqual([0, 1, 2, 3]);
    expect(t.sync.status().geocoding).toBeNull();
  });

  it('Nominatim policy: first (bulk) pass at 1 request/s, later recurring passes at 4 requests/min', async () => {
    let current = Array.from({ length: 3 }, (_, i) => store(String(i + 1), `${STREETS[i]} 1`, 'פתח תקוה'));
    const sleeps: number[] = [];
    const t = setup([['פתח תקוה', PT], [/^[^,]+ d+, פתח תקוה$/, at(PT, 1)]], () => current, { sleeps });
    await t.sync.run();
    await t.sync.addressPass();
    expect(sleeps.length).toBeGreaterThan(0);
    expect(sleeps.every((ms) => ms === 1100)).toBe(true);
    sleeps.length = 0;
    current = [...current, store('9', 'ביאליק 9', 'פתח תקוה'), store('10', 'ביאליק 10', 'פתח תקוה')];
    await t.sync.run();
    await t.sync.addressPass();
    expect(sleeps.every((ms) => ms === 15_000)).toBe(true); // 4 requests per minute once the one-time bulk pass is done
  });

  it("with PRICEIL_STORE_GEOCODE=city only city centres are used; with 'off' stores without coordinates are kept with no location", async () => {
    const c = setup(table, list, { geocode: 'city' });
    await c.sync.run();
    await c.sync.addressPass();
    expect(await c.stores.precisionCounts()).toMatchObject({ exact: 1, city: 3 });
    expect(c.geo.queries.some((q) => q.startsWith('הרצל 1'))).toBe(false);
    const h = freshDb();
    handles.push(h);
    const stores = new KyselyStoreRepository(h.db);
    const off = new StoreSync(fakeProvider(list), stores, null, { intervalHours: 24, geocode: 'off', initialIntervalMs: 1, periodicIntervalMs: 1 });
    await off.run();
    expect(await stores.precisionCounts()).toEqual({ exact: 1, unknown: 4 });
  });
});

describe('automatic background pass', () => {
  it('run() starts the address pass by itself (not awaited by run)', async () => {
    const h = freshDb();
    handles.push(h);
    const geo = fakeGeocoder([['פתח תקוה', PT], [/^הרצל 1, פתח תקוה$/, at(PT, 1)]]);
    const stores = new KyselyStoreRepository(h.db);
    const locator = new StoreLocator(h.db, geo.g, { source: 'nominatim', minIntervalMs: 0 });
    const sync = new StoreSync(fakeProvider(() => [store('1', 'הרצל 1', 'פתח תקוה')]), stores, locator, { intervalHours: 24, geocode: 'address', initialIntervalMs: 0, periodicIntervalMs: 0 });
    await sync.run();
    expect(sync.status().ready).toBe(true);
    await sync.addressPass(); // joins the pass run() started
    expect((await stores.precisionCounts()).address).toBe(1);
  });
});

describe('STORE_SYNC_ENABLED=false', () => {
  it('a due sync is not run and no timer is set: the provider is never asked for stores; the stored stores are served as ready', async () => {
    const h = freshDb();
    handles.push(h);
    const stores = new KyselyStoreRepository(h.db);
    let asked = 0;
    const list = () => [store('1', 'הרצל 1', 'פתח תקוה', { lat: PT.lat, lng: PT.lng })];
    await new StoreSync(fakeProvider(list), stores, null, { intervalHours: 24, geocode: 'off', initialIntervalMs: 0, periodicIntervalMs: 0, autoAddressPass: false }).run();
    // two days later the sync is due, but it is off
    const later = new Date(Date.now() + 48 * 3_600_000);
    const off = new StoreSync(fakeProvider(() => (asked++, list())), stores, null, { intervalHours: 24, geocode: 'off', initialIntervalMs: 0, periodicIntervalMs: 0, autoAddressPass: false, enabled: false, now: () => later });
    expect(await off.isDue()).toBe(true);
    await off.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(0);
    expect(off.status()).toMatchObject({ ready: true, storeCount: 1 });
    off.stop();
  });
});

describe('"loading store data" state', () => {
  it('an empty answer while the first sync is running means loading, not "no stores"', async () => {
    const ctx = await createTestContext({ empty: true, storeSync: { status: () => ({ ready: false, storeCount: 0, geocoding: null }), prioritize: () => {} } });
    const eggs = { items: [{ productId: 'prd_x', qty: 1 }], location: PT, radiusKm: 5 };
    const loading = await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: eggs });
    expect(loading.json().meta).toMatchObject({ storesLoading: true, noStoresInRange: false, candidateStores: 0 });
    const status = await ctx.app.inject({ url: '/v1/status' });
    expect(status.json().stores).toMatchObject({ ready: false, count: 0 });
    await ctx.close();
    const ready = await createTestContext({ empty: true, storeSync: { status: () => ({ ready: true, storeCount: 0, geocoding: { done: 3, total: 10 } }), prioritize: () => {} } });
    const none = await ready.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: eggs });
    expect(none.json().meta).toMatchObject({ storesLoading: false, noStoresInRange: true, locationsRefining: true });
    expect((await ready.app.inject({ url: '/v1/status' })).json().stores.geocoding).toEqual({ done: 3, total: 10 });
    await ready.close();
  });

  it('the compare request asks the sync to geocode the city-level stores around the user first', async () => {
    const asked: string[][] = [];
    const ctx = await createTestContext({ empty: true, storeSync: { status: () => ({ ready: true, storeCount: 2, geocoding: null }), prioritize: (ids) => asked.push(ids) } });
    await ctx.stores.upsertStores([{ id: 'c', nameHe: 'רשת' }], [
      { id: 'a', chainId: 'c', name: 'a', address: '', city: '', lat: PT.lat, lng: PT.lng, precision: 'city' },
      { id: 'b', chainId: 'c', name: 'b', address: '', city: '', lat: PT.lat, lng: PT.lng, precision: 'exact' },
    ]);
    await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: 'prd_x', qty: 1 }], location: PT, radiusKm: 5 } });
    expect(asked).toEqual([['a']]);
    await ctx.close();
  });
});

describe('geocoder choice', () => {
  const base = { NOMINATIM_URL: 'https://nominatim.example', NOMINATIM_USER_AGENT: 'grocery-test/1.0 (test)' };
  it('Google when GOOGLE_GEOCODING_KEY is set (also via GOOGLE_GEOCODING_API_KEY); otherwise Nominatim with the bulk/recurring rates', () => {
    expect(chooseStoreGeocoder(loadEnv({ NODE_ENV: 'test', ...base, GOOGLE_GEOCODING_KEY: 'k' }))).toMatchObject({ name: 'google', initialIntervalMs: 50 });
    expect(chooseStoreGeocoder(loadEnv({ NODE_ENV: 'test', ...base, GOOGLE_GEOCODING_API_KEY: 'k' })).name).toBe('google');
    expect(chooseStoreGeocoder(loadEnv({ NODE_ENV: 'test', ...base }))).toMatchObject({ name: 'nominatim', initialIntervalMs: 1100, periodicIntervalMs: 15_000 });
  });
});

describe('streetForGeocoding / addressQuery (what is sent to the geocoder)', () => {
  it('a house number written first is moved after the street instead of cutting the street off (live: "1, דימונה" was sent)', async () => {
    const { addressQuery } = await import('../geocode/address');
    expect(addressQuery('1 הנשיא', 'דימונה')).toBe('הנשיא 1, דימונה');
    expect(addressQuery('7 דרך הערבה', 'אילת')).toBe('דרך הערבה 7, אילת');
    expect(addressQuery("1 רח' הרצל", 'אשדוד')).toBe('הרצל 1, אשדוד');
    expect(addressQuery('11 שדרות יצחק שמיר', 'באר שבע')).toBe('יצחק שמיר 11, באר שבע');
    expect(addressQuery('.10 חברה חשבונאית', 'זכרון יעקב')).toBe('חברה חשבונאית 10, זכרון יעקב');
    expect(addressQuery('הכרמל 1', 'חיפה')).toBe('הכרמל 1, חיפה'); // unchanged
    expect(addressQuery('העצמאות 65 פינת בן גוריון', 'אשדוד')).toBe('העצמאות 65, אשדוד'); // unchanged
  });
  it("strips street-type abbreviations, a repeated city/country and anything after the house number", async () => {
    const { streetForGeocoding, addressQuery } = await import('../geocode/address');
    expect(streetForGeocoding("שד' הנשיאים 1", 'הוד השרון')).toBe('הנשיאים 1');
    expect(streetForGeocoding("רחוב ז'בוטינסקי 7", 'בני ברק')).toBe("ז'בוטינסקי 7");
    expect(streetForGeocoding("רח' קינג ג'ורג' 27", 'ירושלים')).toBe("קינג ג'ורג' 27");
    expect(streetForGeocoding('העצמאות 65 פינת בן גוריון', 'פתח תקוה')).toBe('העצמאות 65');
    expect(streetForGeocoding('כישור 22, חולון, ישראל', 'חולון')).toBe('כישור 22');
    expect(streetForGeocoding('רוטשילד 72, פתח-תקוה', 'פתח תקוה')).toBe('רוטשילד 72');
    expect(streetForGeocoding('דרך ההדרים 7', 'גני תקוה')).toBe('דרך ההדרים 7');
    expect(streetForGeocoding('מתחם ביג', 'מגדל העמק')).toBe('מתחם ביג');
    expect(streetForGeocoding('הרב מסעוד אשר20א', 'פתח תקווה')).toBe('הרב מסעוד אשר20א');
    expect(addressQuery("שד' הנשיאים 1", 'הוד השרון')).toBe('הנשיאים 1, הוד השרון');
  });
});

describe('switching provider (mock <-> PriceIL) on the same database', () => {
  const list = () => [store('1', 'הרצל 1', 'פתח תקוה'), store('2', 'ויצמן 3', 'פתח תקוה')];
  const table: Parameters<typeof fakeGeocoder>[0] = [['פתח תקוה', PT], ['הרצל 1, פתח תקוה', at(PT, 1)], ['ויצמן 3, פתח תקוה', at(PT, 2)]];
  it('the mock provider refuses the synced database unless allowed; allowed, it replaces the stores and forgets the sync markers, so PriceIL re-syncs instead of trusting an emptied table', async () => {
    const { bootstrapData } = await import('../bootstrap');
    const { MockPriceProvider } = await import('../providers/mock/mock-provider');
    const t = setup(table, list);
    await t.sync.run();
    expect(await t.sync.isDue()).toBe(false); // synced, stores present
    expect(await t.stores.getState('stores_synced_at:fake')).toBeTruthy();
    // the same database is then used with the mock provider (what happened with run.bat and PRICE_PROVIDER switched)
    await expect(bootstrapData(t.h, new MockPriceProvider(), () => {})).rejects.toThrow(/DEMO_ALLOW_REAL_DB=1/);
    expect(await t.stores.getState('stores_synced_at:fake')).toBeTruthy(); // refused: nothing changed
    await bootstrapData(t.h, new MockPriceProvider(), () => {}, { allowRealDb: true }); // DEMO_ALLOW_REAL_DB=1
    expect(await t.stores.count()).toBe(55); // only the mock stores remain
    expect(await t.stores.getState('stores_synced_at:fake')).toBeNull();
    expect(await t.sync.isDue()).toBe(true); // switching back to the PriceIL provider re-syncs
    await t.sync.run();
    expect((await t.stores.near(PT.lat, PT.lng, 5, 50)).length).toBeGreaterThan(0);
  });

  it('sync markers are kept per provider', async () => {
    const t = setup(table, list);
    await t.sync.run();
    const other = new StoreSync({ ...fakeProvider(list), name: 'other' } as PriceProvider, t.stores, t.locator, { intervalHours: 24, geocode: 'address', initialIntervalMs: 0, periodicIntervalMs: 0, autoAddressPass: false });
    expect(await other.isDue()).toBe(true); // its own marker is absent
  });
});

describe('implausible address geocodes', () => {
  const list = () => [store('1', '73 עמק יזראל', 'אשקלון'), store('2', 'הרצל 33', 'אשקלון'), store('3', 'בן גוריון 1', 'אשקלון')];
  const ASH = { lat: 31.6653, lng: 34.565 };
  const table: Parameters<typeof fakeGeocoder>[0] = [
    ['אשקלון', ASH],
    ['73 עמק יזראל, אשקלון', ASH], // the geocoder's "street not found, here is the city": exactly the city centre
    ['הרצל 33, אשקלון', at(ASH, 2)], // a real street address
    ['בן גוריון 1, אשקלון', at(ASH, 40)], // a same-named street 40 km away
  ];

  it('a result exactly on the city centre or far from it is not address-level: the store stays at city level', async () => {
    const t = setup(table, list);
    await t.sync.run();
    await t.sync.addressPass();
    const byId = new Map((await t.stores.near(ASH.lat, ASH.lng, 100, 10, { cityLevelMinKm: 2 })).map((s) => [s.id, s]));
    expect(byId.get('1')!.locationPrecision).toBe('city');
    expect(byId.get('3')!.locationPrecision).toBe('city');
    expect(byId.get('2')!.locationPrecision).toBe('address');
    expect(await t.stores.precisionCounts()).toEqual({ city: 2, address: 1 });
  });

  it('address-level rows cached by an older version are demoted on the next sync (and the geocode is remembered as not found)', async () => {
    const t = setup(table, list);
    await t.sync.run();
    await t.sync.addressPass();
    // what an older, less strict version would have stored
    await t.stores.setLocation('1', ASH.lat, ASH.lng, 'address');
    await t.h.db.updateTable('geocode_cache').set({ found: 1, lat: ASH.lat, lng: ASH.lng }).where('query', 'like', 'addr:%עמק יזראל%').execute();
    expect((await t.stores.precisionCounts()).address).toBe(2);
    await t.sync.run();
    expect((await t.stores.precisionCounts()).address).toBe(1); // store 1 is back at city level
    await t.sync.addressPass();
    expect((await t.stores.precisionCounts()).address).toBe(1); // and it is not re-geocoded into address level again
  });
});

describe('address pass after a restart without a sync (stores up to date)', () => {
  // the city centre is known ONLY from the official list (provider.cityCentres): nothing is geocoded by city name
  const EILAT = { lat: 29.55, lng: 34.95 };
  const list = () => [store('1', 'דרך הערבה 7', 'אילת'), store('2', 'התמרים 10', 'אילת')];
  const table: Parameters<typeof fakeGeocoder>[0] = [
    [/הערבה 7, אילת/, at(EILAT, 279)], // a same-named road far away (real case, Nov 2026)
    ['התמרים 10, אילת', at(EILAT, 1)],
  ];
  const withCentres = (p: PriceProvider) => Object.assign(p, { cityCentres: async () => new Map([['אילת', EILAT]]) });

  /** a first process syncs (no address pass); a second process on the same database starts with the stores up to date */
  async function restarted(prepare?: (t: ReturnType<typeof setup>) => Promise<void>) {
    const t = setup(table, list);
    const first = new StoreSync(withCentres(fakeProvider(list)), t.stores, t.locator, { intervalHours: 24, geocode: 'address', initialIntervalMs: 1100, periodicIntervalMs: 15_000, autoAddressPass: false });
    await first.run();
    await prepare?.(t);
    const locator = new StoreLocator(t.h.db, t.geo.g, { source: 'nominatim', minIntervalMs: 0, sleep: async () => {} });
    const second = new StoreSync(withCentres(fakeProvider(list)), t.stores, locator, { intervalHours: 24, geocode: 'address', initialIntervalMs: 1100, periodicIntervalMs: 15_000, autoAddressPass: false });
    expect(await second.isDue()).toBe(false);
    await second.addressPass();
    return t;
  }
  const precisionOf = async (t: ReturnType<typeof setup>, id: string) => (await t.stores.near(EILAT.lat, EILAT.lng, 500, 10, { cityLevelMinKm: 2 })).find((s) => s.id === id)?.locationPrecision;

  it('still checks each street geocode against the official centre: a result 279 km away is rejected', async () => {
    const t = await restarted();
    expect(t.geo.queries.some((q) => /הערבה 7/.test(q))).toBe(true); // it was geocoded, and the answer was refused
    expect(await precisionOf(t, '1')).toBe('city');
    expect(await precisionOf(t, '2')).toBe('address');
  });

  it('repairs address-level positions that an unchecked pass stored earlier', async () => {
    const t = await restarted(async (t) => {
      const far = at(EILAT, 279);
      await t.stores.setLocation('1', far.lat, far.lng, 'address');
    });
    expect(await precisionOf(t, '1')).toBe('city');
  });
});
