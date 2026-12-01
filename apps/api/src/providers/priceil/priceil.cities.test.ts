import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../../db/database';
import type { Geocoder } from '../../geocode/geocoder';
import { StoreLocator } from '../../geocode/store-locator';
import { KyselyStoreRepository } from '../../repos/stores';
import { StoreSync } from '../../sync/store-sync';
import { freshDb } from '../../test/context';
import { CityResolver, cityKey } from './cities';
import { envelope, fakePriceIl } from './fake-priceil';
import { PriceIlClient } from './client';
import { PriceIlProvider } from './priceil-provider';

type WireStore = { id: number; chainId: string; storeName: string | null; address: string | null; city: string | null; subchainName?: string | null; latitude: null; longitude: null; chain?: unknown };
const REAL: Record<string, WireStore[]> = JSON.parse(readFileSync(new URL('./fixtures/stores_by_city.json', import.meta.url), 'utf8'));

const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

describe('city names in real PriceIL data are unified', () => {
  const storeOf = (city: string | null, storeName = '', address = '') => ({ city, storeName, address });

  it('spelling variants (hyphen, תקווה/תקוה) become ONE city, shown in the most common spelling', () => {
    const stores = [
      ...Array.from({ length: 5 }, () => storeOf('פתח תקווה')),
      ...Array.from({ length: 3 }, () => storeOf('פתח-תקוה')),
      storeOf('פתח תקוה'),
      ...Array.from({ length: 4 }, () => storeOf('באר שבע')),
      storeOf('באר-שבע'),
    ];
    const r = new CityResolver(stores);
    expect(new Set(stores.map((s) => r.resolve(s)))).toEqual(new Set(['פתח תקווה', 'באר שבע']));
    expect(cityKey('פתח-תקווה')).toBe(cityKey('פתח תקוה'));
  });

  it('a numeric city is the official CBS locality code (7100 = Ashkelon); a code missing from the official list is learned from the stores', () => {
    const stores = [
      storeOf('אשקלון'), storeOf('אשקלון'), storeOf('אשקלון'),
      storeOf('7100', 'יוניברס אשקלון- פאור סנטר'), storeOf('7100', 'שוק העיר אשקלון'), storeOf('7100', 'סניף ללא שם עיר'),
      storeOf('9999', 'אין עיר'),
      storeOf('10018', 'יוניברס אשקלון צפון'), storeOf('10018', 'אשקלון מרינה'),
    ];
    const r = new CityResolver(stores);
    expect(r.resolve(stores[5])).toBe('אשקלון'); // no city in its own name, but 7100 is Ashkelon in the official list
    expect(r.learnedCodes.has('7100')).toBe(false); // official codes are never "learned" (a learned guess got 229 wrong: it is Ganei Tikva)
    expect(r.learnedCodes.get('10018')).toBe('אשקלון'); // not an official code: learned from the stores' names
    expect(r.resolve(stores[6])).toBeNull(); // an unknown code with nothing in the name stays unknown
  });

  it('an empty / "unknown" city is inferred from the store name or address', () => {
    const stores = [storeOf('אשקלון'), storeOf('אשקלון'), storeOf('חיפה'), storeOf('חיפה'), storeOf('', 'BE אשקלון מרינה'), storeOf('unknown', 'ויצמן', 'הרצל 5 חיפה'), storeOf(null, 'סניף')];
    const r = new CityResolver(stores);
    expect(r.resolve(stores[4])).toBe('אשקלון');
    expect(r.resolve(stores[5])).toBe('חיפה');
    expect(r.resolve(stores[6])).toBeNull();
  });

  it('"שדרות" (boulevards) in an address never puts a store in the city Sderot; in a store name it can', () => {
    const stores = [storeOf('שדרות'), storeOf('שדרות'), storeOf('חיפה'), storeOf('חיפה'), storeOf('', 'סניף מרכז', 'שדרות בן גוריון 5'), storeOf('', 'רמי לוי שדרות')];
    const r = new CityResolver(stores);
    expect(r.resolve(stores[4])).toBeNull();
    expect(r.resolve(stores[5])).toBe('שדרות');
  });

  it('a place inside a city ("חוצות אשקלון") resolves to the city', () => {
    const stores = [...Array.from({ length: 4 }, () => storeOf('אשקלון')), storeOf('חוצות אשקלון')];
    expect(new CityResolver(stores).resolve(stores[4])).toBe('אשקלון');
  });

  it('on the real data: far more stores get a city than the city field alone gives', () => {
    const all = Object.values(REAL).flat();
    const r = new CityResolver(all);
    const before = all.filter((s) => s.city && !/^\d+$/.test(s.city) && s.city !== 'unknown').length;
    const after = all.filter((s) => r.resolve(s)).length;
    expect(after).toBeGreaterThan(before);
    expect(r.resolve({ city: '7100', storeName: 'סניף', address: '' })).toBe('אשקלון');
  });
});

/** the coordinates a geocoder would give for each city centre */
const CENTRES: Record<string, { lat: number; lng: number }> = {
  'אשקלון': { lat: 31.665, lng: 34.565 },
  'ירושלים': { lat: 31.768, lng: 35.214 },
  'רחובות': { lat: 31.894, lng: 34.811 },
  'שדרות': { lat: 31.525, lng: 34.597 },
};

function geocoder(): Geocoder {
  return {
    async search(q: string) {
      const hit = Object.entries(CENTRES).find(([name]) => q === `${name}, ישראל`);
      return hit ? [{ label: hit[0], location: hit[1] }] : [];
    },
  };
}

async function syncReal() {
  const h = freshDb();
  handles.push(h);
  const merged = new Map<number, WireStore>();
  for (const items of Object.values(REAL)) for (const s of items) merged.set(s.id, s);
  const fake = fakePriceIl([(c) => (c.path === '/stores' ? { json: envelope({ items: [...merged.values()], total: merged.size, page: 1, limit: 1000 }) } : undefined)]);
  const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 0, fetchImpl: fake.fetchImpl, sleep: async () => {} });
  const provider = new PriceIlProvider({ client, ttl: { search: 1, groups: 1, basket: 1 } });
  const stores = new KyselyStoreRepository(h.db);
  const locator = new StoreLocator(h.db, geocoder(), { source: 'nominatim', minIntervalMs: 0 });
  const sync = new StoreSync(provider, stores, locator, { intervalHours: 24, geocode: 'city', initialIntervalMs: 0, periodicIntervalMs: 0, autoAddressPass: false });
  await sync.run();
  return { stores, merged: [...merged.values()] };
}

describe('every city that exists in PriceIL returns stores (real recorded data)', () => {
  /**
   * independent oracle: a store belongs to the city when its city field says so, or the field is unusable (empty / code / "unknown")
   * and the store NAME says so (an address often holds the city as a street name: "שדרות ירושלים" in Ashkelon)
   */
  const unusable = (s: WireStore) => !(s.city ?? '').trim() || /^d+$/.test(s.city!.trim()) || s.city === 'unknown';
  const mentions = (s: WireStore, city: string) => cityKey(s.city) === cityKey(city) || (unusable(s) && ` ${cityKey(s.storeName)} `.includes(` ${cityKey(city)} `));

  for (const [city, floor] of [['אשקלון', 38], ['ירושלים', 80], ['רחובות', 30], ['שדרות', 5]] as const) {
    it(`${city}: stores are found within 10 km of the city centre (at least ${floor})`, async () => {
      const { stores, merged } = await syncReal();
      const near = await stores.near(CENTRES[city].lat, CENTRES[city].lng, 10, 500, { cityLevelMinKm: 2 });
      const expected = merged.filter((s) => mentions(s, city)).length;
      expect(near.length).toBeGreaterThanOrEqual(floor);
      expect(near.length).toBeGreaterThanOrEqual(Math.floor(expected * 0.9)); // at least 90% of what the source says is in that city
      expect(near.every((s) => s.city === near[0].city || s.city !== '')).toBe(true);
    });
  }

  it('Ashkelon in detail: city field, numeric code 7100, empty city and "חוצות אשקלון" all end up in Ashkelon', async () => {
    const { stores, merged } = await syncReal();
    const ids = new Set((await stores.near(CENTRES['אשקלון'].lat, CENTRES['אשקלון'].lng, 10, 500, { cityLevelMinKm: 2 })).map((s) => s.id));
    const byField = merged.filter((s) => s.city === 'אשקלון');
    const byCode = merged.filter((s) => s.city === '7100');
    const hutzot = merged.filter((s) => s.city === 'חוצות אשקלון');
    expect(byField.length).toBeGreaterThanOrEqual(20);
    expect(byCode.length).toBeGreaterThanOrEqual(10);
    for (const s of [...byField, ...byCode, ...hutzot]) expect(ids.has(String(s.id)), `store ${s.id} (${s.city})`).toBe(true);
  });

  it('city-level stores report the real city and a distance of at least the in-city minimum', async () => {
    const { stores } = await syncReal();
    const near = await stores.near(CENTRES['אשקלון'].lat, CENTRES['אשקלון'].lng, 10, 500, { cityLevelMinKm: 2 });
    expect(near.every((s) => s.locationPrecision === 'city' && s.distanceKm >= 2)).toBe(true);
    expect(new Set(near.map((s) => s.city)).has('אשקלון')).toBe(true);
  });
});
