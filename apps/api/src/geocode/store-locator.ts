import type { Db } from '../db/schema';
import { haversineKm } from '../repos/stores';
import { addressQuery, inIsrael } from './address';
import type { GeocodeOptions, Geocoder } from './geocoder';

/** AbortError is the geocoder's own timeout */
const reasonOf = (e: unknown) => ((e as { name?: string })?.name === 'AbortError' ? 'timeout' : e instanceof Error ? e.name : 'error');

export interface LocatorLog {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

export type LocateResult = { status: 'found'; lat: number; lng: number } | { status: 'none' } | { status: 'error' };
type Cached = { found: false } | { found: true; lat: number; lng: number };

/**
 * an address geocode further than this from its city's centre is a wrong homonym (same street name in another town). 12 km covers the
 * largest cities from their official centre (Jerusalem's outer neighbourhoods are 6-8 km out); the former 20 km let through Ben Gurion
 * Street in another town for an Ashkelon store (17 km) and a Kfar Saba store placed 19 km away.
 */
export const MAX_KM_FROM_CITY_CENTRE = 12;
/**
 * A street-address result that lands (almost) exactly on the city centre is the geocoder's fallback for "street not found, here is the
 * city", not a real address: treating it as address-level would claim a precision the store does not have.
 */
export const MIN_KM_FROM_CITY_CENTRE = 0.04;

/** Israel's largest cities (official names), whose neighbourhoods reach up to MAX_KM_FROM_CITY_CENTRE from the centre */
const LARGE_CITIES = new Set([
  'ירושלים', 'תל אביב - יפו', 'חיפה', 'ראשון לציון', 'פתח תקווה', 'אשדוד', 'נתניה', 'באר שבע', 'בני ברק', 'חולון', 'רמת גן', 'אשקלון',
  'רחובות', 'בית שמש', 'בת ים', 'כפר סבא', 'הרצליה', 'חדרה', 'מודיעין-מכבים-רעות', 'נצרת', 'רעננה', 'לוד', 'רמלה', 'אילת',
]);
/** any other locality: a store more than this from the centre is in another town (Yavne: "האגוז 2" was geocoded 10.7 km away) */
export const MAX_KM_FROM_TOWN_CENTRE = 6;
/** how far from its official centre a street address of this city can plausibly be */
export const maxKmFromCentre = (city: string | null | undefined) => (city && LARGE_CITIES.has(city.trim()) ? MAX_KM_FROM_CITY_CENTRE : MAX_KM_FROM_TOWN_CENTRE);

/** is this geocoded address position plausible for a street address in a city with this centre? */
export const plausibleAddressPosition = (p: { lat: number; lng: number }, centre: { lat: number; lng: number }, maxKm = MAX_KM_FROM_CITY_CENTRE) => {
  const km = haversineKm(centre, p);
  return km >= MIN_KM_FROM_CITY_CENTRE && km <= maxKm;
};

export interface StoreLocatorOptions {
  /** which geocoder this is (stored with every cached result) */
  source: 'nominatim' | 'google';
  /** minimum gap between two network geocodes (Nominatim policy: at most 1 request per second) */
  minIntervalMs: number;
  log?: LocatorLog;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Geocodes store addresses and cities, persisting every result (also "not found") in SQLite (`geocode_cache`) keyed by the
 * normalized address / city, so an address is geocoded exactly once and later syncs only pay for new or changed addresses.
 * Network geocodes are serialized and spaced by `minIntervalMs`. A network error is NOT cached (it is retried later).
 */
export class StoreLocator {
  private last = 0;
  /** official centres (CBS locality list): they win over any geocode of the city name */
  private known = new Map<string, { lat: number; lng: number }>();
  private chain: Promise<unknown> = Promise.resolve();
  readonly stats = { network: 0, cacheHits: 0 };

  constructor(
    private db: Db,
    private geocoder: Geocoder,
    private o: StoreLocatorOptions,
  ) {}

  get source() {
    return this.o.source;
  }
  setMinInterval(ms: number) {
    this.o.minIntervalMs = ms;
  }

  private async cached(key: string): Promise<Cached | undefined> {
    const r = await this.db.selectFrom('geocode_cache').selectAll().where('query', '=', key).executeTakeFirst();
    if (!r) return undefined;
    return r.found === 1 && r.lat !== null && r.lng !== null ? { found: true, lat: r.lat, lng: r.lng } : { found: false };
  }
  private async store(key: string, p: { lat: number; lng: number } | null) {
    await this.db
      .insertInto('geocode_cache')
      .values({ query: key, lat: p?.lat ?? null, lng: p?.lng ?? null, found: p ? 1 : 0, source: this.o.source })
      .onConflict((oc) => oc.column('query').doNothing())
      .execute();
  }

  /** official city centres (city name -> centre); replaces the set given before */
  setKnownCities(centres: Map<string, { lat: number; lng: number }>) {
    this.known = new Map(centres);
  }

  /** cache lookups never touch the network; an official centre wins over a cached geocode */
  async cachedCity(city: string): Promise<Cached | undefined> {
    const k = this.known.get(city);
    if (k) return { found: true, lat: k.lat, lng: k.lng };
    return this.cached(`city:${city}`);
  }
  /**
   * A cached address result turned out to be implausible (far from the city's centre): forget it, so the address pass geocodes it again
   * with the current geocoder and the correct centre (and caches "not found" if it is still implausible).
   */
  async forgetAddress(key: string) {
    await this.db.deleteFrom('geocode_cache').where('query', '=', `addr:${key}`).execute();
  }
  async cachedAddress(key: string): Promise<Cached | undefined> {
    return this.cached(`addr:${key}`);
  }

  /** one network geocode, serialized and spaced */
  private async search(query: string, o?: GeocodeOptions) {
    const run = async () => {
      const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      const now = this.o.now ?? Date.now;
      const wait = this.last + this.o.minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      this.last = now();
      this.stats.network++;
      return this.geocoder.search(query, o);
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  async locateCity(city: string): Promise<LocateResult> {
    const hit = await this.cachedCity(city);
    if (hit) {
      this.stats.cacheHits++;
      return hit.found ? { status: 'found', lat: hit.lat, lng: hit.lng } : { status: 'none' };
    }
    try {
      // only a settlement (or part of one) counts: a street named after the city is not the city
      const p = (await this.search(city, { settlement: true }))[0]?.location;
      const ok = p && inIsrael(p) ? p : null;
      await this.store(`city:${city}`, ok);
      return ok ? { status: 'found', ...ok } : { status: 'none' };
    } catch (e) {
      this.o.log?.warn({ reason: reasonOf(e) }, `city geocoding failed (${reasonOf(e)}); will retry on a later sync`);
      return { status: 'error' };
    }
  }

  /**
   * Geocode a street address. `cityCentre` (when known) guards against wrong-town homonyms: a result more than
   * MAX_KM_FROM_CITY_CENTRE away is rejected and cached as "not found", so the store stays at its city centre.
   */
  async locateAddress(key: string, address: string, city: string, cityCentre?: { lat: number; lng: number } | null): Promise<LocateResult> {
    const hit = await this.cachedAddress(key);
    if (hit) {
      this.stats.cacheHits++;
      return hit.found ? { status: 'found', lat: hit.lat, lng: hit.lng } : { status: 'none' };
    }
    try {
      const p = (await this.search(addressQuery(address, city)))[0]?.location;
      const ok = p && inIsrael(p) && (!cityCentre || plausibleAddressPosition(p, cityCentre, maxKmFromCentre(city))) ? p : null;
      await this.store(`addr:${key}`, ok);
      return ok ? { status: 'found', ...ok } : { status: 'none' };
    } catch (e) {
      this.o.log?.warn({ reason: reasonOf(e) }, `address geocoding failed (${reasonOf(e)}); will retry on a later sync`);
      return { status: 'error' };
    }
  }
}
