import { sql } from 'kysely';
import type { LocatedStoreInfo, StoreInfo } from '../engine/evaluate';
import type { Db } from '../db/schema';
import type { ChainInfo, LocatedStore } from '../providers/price-provider';

export interface StoreRepository {
  /** Sync branches from the provider (hybrid mode: stores live in the DB, prices stay live). */
  upsertStores(chains: ChainInfo[], stores: LocatedStore[]): Promise<void>;
  /**
   * Branches within radius, nearest first, with straight-line one-way distance in km. A city-level store (placed at its city centre)
   * has no real position inside the city, so its distance is the distance to the centre but never below `cityLevelMinKm`.
   */
  near(lat: number, lng: number, radiusKm: number, limit: number, opts?: { cityLevelMinKm?: number }): Promise<LocatedStoreInfo[]>;
  /**
   * Stores with NO known location (precision 'unknown', NULL coordinates) of these chains, ordered by id. They have no distance and
   * never appear in a radius search; the comparison adds them only when the user asks for them.
   */
  unlocatedOfChains(chainIds: string[], limit: number): Promise<StoreInfo[]>;
  /** how many stores have no known location */
  unlocatedCount(): Promise<number>;
  /** key/value bookkeeping, e.g. when branches were last synced */
  getState(key: string): Promise<string | null>;
  setState(key: string, value: string): Promise<void>;
  /** delete every state entry whose key starts with `prefix` */
  clearStatePrefix(prefix: string): Promise<void>;
  count(): Promise<number>;
  /** chains that have at least one store, most stores first */
  chainsWithStores(): Promise<Array<{ id: string; nameHe: string; stores: number }>>;
  /** set a store's location directly (e.g. a manual override) */
  setLocation(storeId: string, lat: number, lng: number, precision: 'address' | 'city' | 'manual'): Promise<void>;
  /** an address geocode arrived: move every store with that address key (unless it has exact/manual coordinates) */
  applyAddressLocation(addressKey: string, lat: number, lng: number): Promise<number>;
  /** stores placed at their city centre whose street address has never been geocoded (no cache entry), grouped by address key */
  pendingAddresses(): Promise<Array<{ key: string; address: string; city: string; storeIds: string[] }>>;
  /** stores currently placed at address level (id, city, address key, position), to re-check their geocodes */
  addressLevelStores(): Promise<Array<{ id: string; city: string; addressKey: string | null; lat: number; lng: number }>>;
  /** every placed store with its position (null for 'unknown'), for audits */
  allStores(): Promise<Array<{ id: string; chainId: string; name: string; address: string; city: string; lat: number | null; lng: number | null; precision: string }>>;
  getOverrides(): Promise<Map<string, { lat: number; lng: number }>>;
  setOverride(storeId: string, lat: number, lng: number, note?: string): Promise<void>;
  clearOverride(storeId: string): Promise<void>;
  precisionCounts(): Promise<Record<string, number>>;
  /** the nearest store anywhere (ignoring the radius) and the cities the data covers: explains an empty result */
  coverage(lat: number, lng: number): Promise<{ totalStores: number; nearestStoreKm: number | null; nearestStoreCity: string | null; cities: string[] }>;
  /** delete stores that are not in `keepIds` (a full sync from a provider is the complete list); returns how many were removed */
  pruneExcept(keepIds: string[]): Promise<number>;
}

/**
 * Pluggable travel-distance source. Default = straight line (haversine, already in
 * StoreInfo.distanceKm). Implement this with Google Distance Matrix / OSRM / Waze to return real
 * driving distance — nothing else in the engine changes.
 */
export interface DistanceProvider {
  refine(origin: { lat: number; lng: number }, stores: LocatedStoreInfo[]): Promise<LocatedStoreInfo[]>;
}
export const straightLineDistance: DistanceProvider = { refine: async (_o, s) => s };

const rad = (d: number) => (d * Math.PI) / 180;
const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  /** one or two longitude intervals (two when the box crosses the antimeridian; whole range near the poles) */
  lngRanges: Array<[number, number]>;
}

/**
 * Smallest lat/lng box that contains every point within `radiusKm` of the centre (slightly padded so
 * rounding can never exclude a point that the exact haversine test would include).
 */
export function boundingBox(lat: number, lng: number, radiusKm: number): BoundingBox {
  const angular = (radiusKm / EARTH_RADIUS_KM) * 1.001 + 1e-9; // radians
  const dLat = (angular * 180) / Math.PI;
  const minLat = Math.max(-90, lat - dLat);
  const maxLat = Math.min(90, lat + dLat);
  // longitude half-width at the box's worst (highest-|lat|) edge
  const edgeLat = Math.min(89.999, Math.max(Math.abs(minLat), Math.abs(maxLat)));
  const ratio = Math.sin(angular) / Math.cos(rad(edgeLat));
  if (maxLat >= 90 || minLat <= -90 || ratio >= 1) return { minLat, maxLat, lngRanges: [[-180, 180]] };
  const dLng = (Math.asin(ratio) * 180) / Math.PI;
  const lo = lng - dLng;
  const hi = lng + dLng;
  if (lo < -180) return { minLat, maxLat, lngRanges: [[lo + 360, 180], [-180, hi]] };
  if (hi > 180) return { minLat, maxLat, lngRanges: [[lo, 180], [-180, hi - 360]] };
  return { minLat, maxLat, lngRanges: [[lo, hi]] };
}

/**
 * Geo search without PostGIS: (1) indexed bounding-box prefilter on (lat, lng), (2) exact haversine
 * distance in code, (3) filter by radius, (4) sort by distance, (5) limit.
 */
export class KyselyStoreRepository implements StoreRepository {
  constructor(private db: Db) {}

  async upsertStores(chains: ChainInfo[], stores: LocatedStore[]) {
    await this.db.transaction().execute(async (trx) => {
      for (const ch of chains)
        await trx.insertInto('chains').values({ id: ch.id, name_he: ch.nameHe }).onConflict((oc) => oc.column('id').doUpdateSet({ name_he: ch.nameHe })).execute();
      const now = new Date().toISOString();
      for (const s of stores)
        await trx
          .insertInto('stores')
          .values({ id: s.id, chain_id: s.chainId, name: s.name, address: s.address, city: s.city, lat: s.lat, lng: s.lng, loc_precision: s.precision ?? 'exact', address_key: s.addressKey ?? null })
          .onConflict((oc) => oc.column('id').doUpdateSet({ name: s.name, address: s.address, city: s.city, lat: s.lat, lng: s.lng, loc_precision: s.precision ?? 'exact', address_key: s.addressKey ?? null, synced_at: now }))
          .execute();
    });
  }

  async near(lat: number, lng: number, radiusKm: number, limit: number, opts: { cityLevelMinKm?: number } = {}): Promise<LocatedStoreInfo[]> {
    const cityMin = opts.cityLevelMinKm ?? 0;
    const box = boundingBox(lat, lng, radiusKm);
    const rows = await this.db
      .selectFrom('stores')
      .innerJoin('chains', 'chains.id', 'stores.chain_id')
      .select(['stores.id', 'stores.chain_id', 'chains.name_he as chain_name', 'stores.name', 'stores.address', 'stores.city', 'stores.lat', 'stores.lng', 'stores.loc_precision'])
      .where('stores.lat', '>=', box.minLat)
      .where('stores.lat', '<=', box.maxLat)
      .where((eb) => eb.or(box.lngRanges.map(([a, b]) => eb.and([eb('stores.lng', '>=', a), eb('stores.lng', '<=', b)]))))
      .where('stores.loc_precision', '<>', 'unknown') // NULL coordinates never match the box anyway; explicit for the reader
      .execute();
    return rows
      .filter((r): r is typeof r & { lat: number; lng: number; loc_precision: 'exact' | 'address' | 'city' | 'manual' } => r.lat !== null && r.lng !== null && r.loc_precision !== 'unknown')
      .map((r) => {
        const p = { lat: r.lat, lng: r.lng };
        const d = haversineKm({ lat, lng }, p);
        return {
          id: r.id, chainId: r.chain_id, chainName: r.chain_name, name: r.name, address: r.address, city: r.city,
          location: p, distanceKm: r.loc_precision === 'city' ? Math.max(d, cityMin) : d, locationPrecision: r.loc_precision,
        };
      })
      .filter((s) => s.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async unlocatedOfChains(chainIds: string[], limit: number): Promise<StoreInfo[]> {
    if (!chainIds.length || limit <= 0) return [];
    const rows = await this.db
      .selectFrom('stores')
      .innerJoin('chains', 'chains.id', 'stores.chain_id')
      .select(['stores.id', 'stores.chain_id', 'chains.name_he as chain_name', 'stores.name', 'stores.address', 'stores.city'])
      .where('stores.loc_precision', '=', 'unknown')
      .where('stores.chain_id', 'in', chainIds)
      .orderBy('stores.id')
      .limit(limit)
      .execute();
    return rows.map((r) => ({ id: r.id, chainId: r.chain_id, chainName: r.chain_name, name: r.name, address: r.address, city: r.city, location: null, distanceKm: null, locationPrecision: 'unknown' as const }));
  }

  async unlocatedCount() {
    const r = await this.db.selectFrom('stores').select((eb) => eb.fn.countAll<number>().as('n')).where('loc_precision', '=', 'unknown').executeTakeFirstOrThrow();
    return Number(r.n);
  }

  async allStores() {
    const rows = await this.db.selectFrom('stores').select(['id', 'chain_id', 'name', 'address', 'city', 'lat', 'lng', 'loc_precision']).orderBy('id').execute();
    return rows.map((r) => ({ id: r.id, chainId: r.chain_id, name: r.name, address: r.address, city: r.city, lat: r.lat, lng: r.lng, precision: r.loc_precision }));
  }

  async setLocation(storeId: string, lat: number, lng: number, precision: 'address' | 'city' | 'manual') {
    await this.db.updateTable('stores').set({ lat, lng, loc_precision: precision }).where('id', '=', storeId).execute();
  }

  async applyAddressLocation(addressKey: string, lat: number, lng: number) {
    const r = await this.db
      .updateTable('stores')
      .set({ lat, lng, loc_precision: 'address' })
      .where('address_key', '=', addressKey)
      .where('loc_precision', 'in', ['city', 'address']) // never 'unknown': a store with no city has no address key either
      .executeTakeFirst();
    return Number(r.numUpdatedRows);
  }

  async pendingAddresses() {
    const rows = await this.db
      .selectFrom('stores as s')
      .leftJoin('geocode_cache as g', (j) => j.on(sql<boolean>`g.query = 'addr:' || s.address_key`))
      .select(['s.id', 's.address', 's.city', 's.address_key'])
      .where('s.loc_precision', '=', 'city')
      .where('s.address_key', 'is not', null)
      .where('g.query', 'is', null)
      .orderBy('s.id')
      .execute();
    const byKey = new Map<string, { key: string; address: string; city: string; storeIds: string[] }>();
    for (const r of rows) {
      const e = byKey.get(r.address_key!) ?? byKey.set(r.address_key!, { key: r.address_key!, address: r.address, city: r.city, storeIds: [] }).get(r.address_key!)!;
      e.storeIds.push(r.id);
    }
    return [...byKey.values()];
  }

  async addressLevelStores() {
    const rows = await this.db.selectFrom('stores').select(['id', 'city', 'address_key', 'lat', 'lng']).where('loc_precision', '=', 'address').execute();
    return rows.flatMap((r) => (r.lat !== null && r.lng !== null ? [{ id: r.id, city: r.city, addressKey: r.address_key, lat: r.lat, lng: r.lng }] : []));
  }
  async getOverrides() {
    const rows = await this.db.selectFrom('store_location_overrides').selectAll().execute();
    return new Map(rows.map((r) => [r.store_id, { lat: r.lat, lng: r.lng }]));
  }
  async setOverride(storeId: string, lat: number, lng: number, note?: string) {
    const now = new Date().toISOString();
    await this.db.insertInto('store_location_overrides').values({ store_id: storeId, lat, lng, note: note ?? null }).onConflict((oc) => oc.column('store_id').doUpdateSet({ lat, lng, note: note ?? null, updated_at: now })).execute();
    await this.setLocation(storeId, lat, lng, 'manual');
  }
  async clearOverride(storeId: string) {
    await this.db.deleteFrom('store_location_overrides').where('store_id', '=', storeId).execute();
  }

  async coverage(lat: number, lng: number) {
    const total = await this.count();
    const nearest = total ? (await this.near(lat, lng, 25_000, 1))[0] : undefined;
    const rows = await this.db.selectFrom('stores').select(['city', (eb) => eb.fn.countAll<number>().as('n')]).where('city', '<>', '').groupBy('city').orderBy('n', 'desc').limit(12).execute();
    return { totalStores: total, nearestStoreKm: nearest ? Math.round(nearest.distanceKm * 10) / 10 : null, nearestStoreCity: nearest?.city || null, cities: rows.map((r) => r.city) };
  }

  async precisionCounts() {
    const rows = await this.db.selectFrom('stores').select(['loc_precision', (eb) => eb.fn.countAll<number>().as('n')]).groupBy('loc_precision').execute();
    return Object.fromEntries(rows.map((r) => [r.loc_precision, Number(r.n)]));
  }

  async getState(key: string) {
    const r = await this.db.selectFrom('sync_state').select('value').where('key', '=', key).executeTakeFirst();
    return r?.value ?? null;
  }
  async setState(key: string, value: string) {
    const now = new Date().toISOString();
    await this.db.insertInto('sync_state').values({ key, value }).onConflict((oc) => oc.column('key').doUpdateSet({ value, updated_at: now })).execute();
  }
  async pruneExcept(keepIds: string[]) {
    const r = await this.db.deleteFrom('stores').where(sql<boolean>`id NOT IN (SELECT value FROM json_each(${JSON.stringify(keepIds)}))`).executeTakeFirst();
    return Number(r.numDeletedRows);
  }

  async clearStatePrefix(prefix: string) {
    await this.db.deleteFrom('sync_state').where(sql<boolean>`substr(key, 1, ${prefix.length}) = ${prefix}`).execute();
  }

  async chainsWithStores() {
    const rows = await this.db
      .selectFrom('chains')
      .innerJoin('stores', 'stores.chain_id', 'chains.id')
      .select(['chains.id', 'chains.name_he', (eb) => eb.fn.countAll<number>().as('n')])
      .groupBy(['chains.id', 'chains.name_he'])
      .orderBy('n', 'desc')
      .orderBy('chains.id')
      .execute();
    return rows.map((r) => ({ id: r.id, nameHe: r.name_he, stores: Number(r.n) }));
  }

  async count() {
    const r = await this.db.selectFrom('stores').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    return Number(r.n);
  }
}
