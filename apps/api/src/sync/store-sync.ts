import { addressKey } from '../geocode/address';
import { maxKmFromCentre, plausibleAddressPosition, type StoreLocator } from '../geocode/store-locator';
import type { LocatedStore, PriceProvider, ProviderStore } from '../providers/price-provider';
import type { StoreRepository } from '../repos/stores';

export interface SyncLog {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

export interface StoreStatus {
  /** false until the first sync has placed every store at (at least) its city centre */
  ready: boolean;
  storeCount: number;
  /** background address geocoding: progress, or null when idle */
  geocoding: { done: number; total: number } | null;
}

export interface StoreSyncOptions {
  intervalHours: number;
  log?: SyncLog;
  now?: () => Date;
  /** 'address' = geocode street addresses, falling back to the city centre; 'city' = city centres only; 'off' = skip stores without coordinates */
  geocode: 'address' | 'city' | 'off';
  /** minimum gap between geocodes during the first (bulk) pass, then during later periodic passes (Nominatim policy: 1/s one-time, 4/min when recurring) */
  initialIntervalMs: number;
  periodicIntervalMs: number;
  /** start the background address pass right after each sync (default true; tests drive it by hand) */
  autoAddressPass?: boolean;
  /** false (STORE_SYNC_ENABLED=false): serve the stores already in the database and never ask the provider for its store list */
  enabled?: boolean;
}

/** sync bookkeeping is per provider: the stores table is replaced wholesale when another provider is used, so its markers must not survive that */
export const SYNC_KEYS = { ready: 'stores_ready_at', synced: 'stores_synced_at', passDone: 'address_pass_completed_at', logic: 'store_sync_logic' } as const;

/**
 * Version of the placement logic (city resolution, centres, geocoding rules). A database synced by an older version is re-synced on the
 * next start instead of keeping its placements until the regular interval: v2 = official CBS localities and centres, postcodes,
 * non-physical records skipped, settlement-only city geocoding (fixes stores placed 35-140 km from their town); v3 = normalized city
 * aliases; v4 = plausibility radius by locality size (6 km for towns, 12 km for the largest cities). A new version also restarts the address pass as a one-time bulk job (Nominatim: 1 request/s), since the re-placed stores
 * have new address keys; the recurring 4 requests/min would take hours for that one-off backlog.
 */
// 5: number-first addresses ("1 הנשיא") are geocoded as "הנשיא 1" under a new address key; official centres are loaded before any
//    address pass (a pass resumed without a sync had accepted geocodes 100+ km away)
// 6: stores with only a street address are placed by the official street list + postcode region / chain towns; chain ח. כהן named and
//    its branches given addresses
// 7: a city field that is not an official locality yields to an official city named in the store's name/address, or to a known
//    place with a verified centre (Tzemach, Emek Hefer industrial park)
// 8: stores with no location at all are kept (NULL coordinates, precision 'unknown') instead of being skipped
export const STORE_SYNC_LOGIC_VERSION = '8';

/** a store no source could place: stored with NULL coordinates and precision 'unknown' (see migration 006) */
const unknownLocation = (s: ProviderStore, key: string | null): LocatedStore => ({ ...s, lat: null, lng: null, precision: 'unknown', addressKey: key });

interface Pending {
  key: string;
  address: string;
  city: string;
  storeIds: string[];
}

/**
 * Keeps the local `stores` table in sync with the provider and places every store:
 *   1. manual override (store_location_overrides)    -> precision manual
 *   2. coordinates delivered by the source             -> exact
 *   3. street address geocoded (cached by address)     -> address
 *   4. official centre of the city (CBS locality list) -> city
 *   5. city centre geocoded (cached by city)           -> city (only for names that are not an official locality)
 *   (a store with none of these is skipped and counted)
 * Phase A (`run`) places stores at their city centre as fast as the geocoder allows and marks the data ready.
 * Phase B (address pass) then refines city-level stores to their street address IN THE BACKGROUND, only for addresses that
 * were never geocoded before. Nearby search always runs locally on this table.
 */
export class StoreSync {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<{ stores: number }> | null = null;
  private pass: Promise<{ geocoded: number; found: number; errors: number }> | null = null;
  private ready = false;
  private geo: { done: number; total: number } | null = null;
  private prioritized = new Set<string>();
  private count = 0;
  /** official city centres were given to the locator (by a sync, or by the address pass itself after a restart without a sync) */
  private centresLoaded = false;

  constructor(
    private provider: PriceProvider & { resetSnapshot?: () => void; cityCentres?: () => Promise<Map<string, { lat: number; lng: number }>> },
    private stores: StoreRepository,
    private locator: StoreLocator | null,
    private opts: StoreSyncOptions,
  ) {}

  private key(k: keyof typeof SYNC_KEYS) {
    return `${SYNC_KEYS[k]}:${this.provider.name}`;
  }

  status(): StoreStatus {
    return { ready: this.ready, storeCount: this.count, geocoding: this.geo };
  }

  /** locate these stores' street addresses first (e.g. the stores around a user who just asked for a comparison) */
  prioritize(storeIds: string[]) {
    for (const id of storeIds) this.prioritized.add(id);
  }

  run(): Promise<{ stores: number }> {
    return (this.running ??= this.doRun().finally(() => {
      this.running = null;
    }));
  }

  private async doRun() {
    const started = Date.now();
    const log = this.opts.log;
    this.provider.resetSnapshot?.();
    const [chains, raw] = [await this.provider.listChains(), await this.provider.listStores()];
    await this.loadKnownCities();
    const overrides = await this.stores.getOverrides();
    const useAddress = this.opts.geocode === 'address' && !!this.locator;
    const useCity = this.opts.geocode !== 'off' && !!this.locator;

    const located: LocatedStore[] = [];
    const needCity = new Map<string, ProviderStore[]>();
    let noLocation = 0;
    for (const s of raw) {
      const key = addressKey(s.address, s.city);
      const ov = overrides.get(s.id);
      let place: { lat: number; lng: number; precision: LocatedStore['precision'] } | null = null;
      if (ov) place = { ...ov, precision: 'manual' };
      else if (s.lat !== null && s.lng !== null) place = { lat: s.lat, lng: s.lng, precision: 'exact' };
      else if (useCity && this.locator) {
        const a = useAddress && key ? await this.locator.cachedAddress(key) : undefined;
        const c = s.city ? await this.locator.cachedCity(s.city) : undefined;
        if (a?.found) place = { lat: a.lat, lng: a.lng, precision: 'address' };
        else if (c?.found) place = { lat: c.lat, lng: c.lng, precision: 'city' };
        else if (s.city && !c) (needCity.get(s.city) ?? needCity.set(s.city, []).get(s.city)!).push(s);
        else noLocation++;
      } else noLocation++;
      if (place) located.push({ ...s, lat: place.lat, lng: place.lng, precision: place.precision, addressKey: key });
      // no position from any source: KEPT with no coordinates (precision 'unknown'), never dropped or given a made-up position
      else if (!(s.city && needCity.get(s.city)?.includes(s))) located.push(unknownLocation(s, key));
    }
    await this.stores.upsertStores(chains, located);

    // phase A: cities not seen before (first run: a few minutes). Each finished city makes its stores usable immediately.
    let cityGeocoded = 0;
    let cityMissing = 0;
    if (this.locator) this.locator.setMinInterval(await this.interval());
    for (const [city, group] of needCity) {
      const r = await this.locator!.locateCity(city);
      cityGeocoded++;
      if (r.status === 'found') {
        const placed = group.map((s) => ({ ...s, lat: r.lat, lng: r.lng, precision: 'city' as const, addressKey: addressKey(s.address, s.city) }));
        await this.stores.upsertStores([], placed);
        located.push(...placed);
      } else {
        cityMissing += group.length;
        const kept = group.map((s) => unknownLocation(s, addressKey(s.address, s.city)));
        await this.stores.upsertStores([], kept);
        located.push(...kept);
        if (r.status === 'none') log?.info({ stores: group.length }, `city could not be located; ${group.length} stores kept without a location`);
      }
      if (cityGeocoded % 25 === 0) log?.info({ done: cityGeocoded, total: needCity.size }, `located ${cityGeocoded} of ${needCity.size} cities`);
    }

    await this.demoteImplausibleAddresses(log);
    await this.stores.pruneExcept(located.map((s) => s.id));
    this.count = located.length;
    const now = (this.opts.now?.() ?? new Date()).toISOString();
    await this.stores.setState(this.key('synced'), now);
    await this.stores.setState(this.key('ready'), now);
    if ((await this.stores.getState(this.key('logic'))) !== STORE_SYNC_LOGIC_VERSION) await this.stores.clearStatePrefix(this.key('passDone'));
    await this.stores.setState(this.key('logic'), STORE_SYNC_LOGIC_VERSION);
    this.ready = true;
    const precision = await this.stores.precisionCounts();
    log?.info(
      { stores: located.length, byPrecision: precision, noLocation: noLocation + cityMissing, seconds: Math.round((Date.now() - started) / 1000) },
      `store sync finished: ${located.length} stores (${precision.exact ?? 0} exact, ${precision.address ?? 0} address, ${precision.city ?? 0} city, ${precision.manual ?? 0} manual, ${precision.unknown ?? 0} with no known location)`,
    );
    if (useAddress && this.opts.autoAddressPass !== false) void this.addressPass();
    return { stores: located.length };
  }

  /**
   * Address-level positions that are not plausible (exactly on the city centre = the geocoder's fallback, or far from the city) go back to
   * city level, and their cached geocode is dropped so the address pass tries again with the current geocoder (which caches "not found"
   * when the result is still implausible). Repairs results cached by an older, less strict version too.
   */
  private async demoteImplausibleAddresses(log?: SyncLog) {
    if (!this.locator) return;
    let demoted = 0;
    for (const s of await this.stores.addressLevelStores()) {
      const centre = s.city ? await this.locator.cachedCity(s.city) : undefined;
      if (!centre?.found || plausibleAddressPosition(s, centre, maxKmFromCentre(s.city))) continue;
      await this.stores.setLocation(s.id, centre.lat, centre.lng, 'city');
      if (s.addressKey) await this.locator.forgetAddress(s.addressKey);
      demoted++;
    }
    if (demoted) log?.info({ demoted }, `moved ${demoted} implausible address-level locations back to city level`);
  }

  /**
   * Official city centres win over geocoding the city NAME (which matched same-named streets in other towns), and they are what the
   * address pass checks every street geocode against. They must be loaded before ANY address is geocoded: a start with up-to-date
   * stores runs no sync, and an address pass without them accepted any result (Nov 2026: Eilat, Kiryat Shmona and Dimona stores were
   * placed 110-280 km away).
   */
  private async loadKnownCities() {
    if (!this.locator || !this.provider.cityCentres) return;
    this.locator.setKnownCities(await this.provider.cityCentres());
    this.centresLoaded = true;
  }

  /** the geocoder's spacing: bulk speed for the first pass ever, the recurring-use limit afterwards */
  private async interval() {
    return (await this.stores.getState(this.key('passDone'))) ? this.opts.periodicIntervalMs : this.opts.initialIntervalMs;
  }

  /** background: street-address geocoding for stores still at their city centre (only never-geocoded addresses) */
  addressPass(): Promise<{ geocoded: number; found: number; errors: number }> {
    return (this.pass ??= this.doAddressPass().finally(() => {
      this.pass = null;
    }));
  }

  private async doAddressPass(): Promise<{ geocoded: number; found: number; errors: number }> {
    const out = { geocoded: 0, found: 0, errors: 0 };
    if (!this.locator || this.opts.geocode !== 'address') return out; // city-only / off: street addresses are never geocoded
    try {
      const log = this.opts.log;
      if (!this.centresLoaded && this.provider.cityCentres) {
        // started without a sync (stores up to date): load the official centres first, and repair what an unchecked pass placed
        try {
          await this.loadKnownCities();
        } catch (e) {
          log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'official city centres could not be loaded; address geocoding waits for the next sync');
          return out;
        }
        await this.demoteImplausibleAddresses(log);
      }
      const gap = await this.interval();
      this.locator.setMinInterval(gap);
      const queue: Pending[] = await this.stores.pendingAddresses();
      let done = 0;
      const total = queue.length;
      this.geo = total ? { done: 0, total } : null;
      if (total) log?.info({ total, minIntervalMs: gap }, `address geocoding started for ${total} addresses (background)`);
      let consecutiveErrors = 0;
      while (queue.length) {
        // stores around a user who just asked for a comparison go first
        let idx = queue.findIndex((p) => p.storeIds.some((id) => this.prioritized.has(id)));
        if (idx < 0) idx = 0;
        const p = queue.splice(idx, 1)[0];
        const centre = await this.locator.cachedCity(p.city);
        const r = await this.locator.locateAddress(p.key, p.address, p.city, centre?.found ? centre : null);
        if (r.status === 'error') {
          out.errors++;
          if (++consecutiveErrors >= 5) {
            log?.warn({ remaining: queue.length + 1 }, 'address geocoding paused after repeated errors; it resumes on the next start or sync');
            break;
          }
          continue;
        }
        consecutiveErrors = 0;
        out.geocoded++;
        if (r.status === 'found') {
          out.found++;
          await this.stores.applyAddressLocation(p.key, r.lat, r.lng);
        }
        this.geo = { done: ++done, total };
        if (done % 50 === 0) log?.info({ done, total }, `geocoded ${done} of ${total} addresses`);
      }
      if (!queue.length) await this.stores.setState(this.key('passDone'), (this.opts.now?.() ?? new Date()).toISOString());
      if (total) {
        const precision = await this.stores.precisionCounts();
        log?.info({ ...out, byPrecision: precision }, `address geocoding finished: ${out.found} of ${out.geocoded} addresses found; ${precision.address ?? 0} stores at address level, ${precision.city ?? 0} at city level`);
      }
    } finally {
      this.geo = null;
    }
    return out;
  }

  /** true when there are no stores yet, they were placed by an older version of the logic, or the last sync is older than the interval */
  async isDue(): Promise<boolean> {
    const last = await this.stores.getState(this.key('synced'));
    if (!last || (await this.stores.count()) === 0) return true;
    if ((await this.stores.getState(this.key('logic'))) !== STORE_SYNC_LOGIC_VERSION) return true;
    return (this.opts.now?.() ?? new Date()).getTime() - new Date(last).getTime() >= this.opts.intervalHours * 3_600_000;
  }

  /** run now if due (in the background, never throws), resume pending address geocoding, then repeat every `intervalHours` */
  async start() {
    this.count = await this.stores.count();
    this.ready = !!(await this.stores.getState(this.key('ready'))) && this.count > 0;
    if (this.opts.enabled === false) {
      this.opts.log?.info({ stores: this.count }, 'store sync is off (STORE_SYNC_ENABLED=false); serving the stores in the database');
      return;
    }
    const go = (): void => {
      this.run().catch((e) => {
        this.opts.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'store sync failed; retrying in 5 minutes');
        setTimeout(go, 300_000).unref();
      });
    };
    if (await this.isDue()) go();
    else {
      this.opts.log?.info({}, 'stores are up to date; next sync is scheduled');
      if (this.opts.geocode === 'address' && this.opts.autoAddressPass !== false) void this.addressPass(); // resume what a previous run did not finish
    }
    this.timer = setInterval(go, this.opts.intervalHours * 3_600_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
