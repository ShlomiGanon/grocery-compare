import type { Database } from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { getHeapStatistics } from 'node:v8';
import { areaKey } from '../index/snapshot';
import type { FilePrice } from '../prices/files/compare-source';
import type { CachedPrice } from '../prices/price-cache';
import { onPriceChange, type PriceChange } from '../prices/change-events';

/**
 * Area snapshots of the fast compare path (Phase 11 Layer 3, docs/PHASE11_LAYER3_DESIGN.md section 4; DECISIONS.md D-46).
 *
 * In memory, per store, the exact rows the fast path reads for it (`price_cache` answers and the store's file prices), for the
 * products comparisons asked about, shared by every area that contains the store. Reads go through: what is not held yet is read
 * from SQLite in one query and kept, so a repeat comparison in the area reads no database. The rows are kept as read (not as Layer
 * 2's float32 segments), so the engine gets exactly the inputs the classic path builds, which the golden corpus checks.
 *
 * Lifecycle: a store's rows are dropped when its prices change (`onPriceChange`), all rows when every store's may have. Areas are
 * used least-recently first: one idle for longer than `idleMinutes` is dropped, and the oldest go while the estimated size is over
 * `memoryMb`; a store's rows go with the last area that holds it.
 *
 * Pause (design section 4): while the process heap is above 80 % of its limit, nothing new is kept. Reads still answer (from the
 * database, as the classic path does); nothing is turned off. Health reports how long the snapshots have been paused.
 */

/** estimated bytes per held row (object, Date, map entry): for the memory cap only */
const ROW_BYTES = 220;
/** above this share of the heap limit, nothing new is kept */
const PAUSE_AT = 0.8;
const heapUse = () => {
  const h = getHeapStatistics();
  return h.used_heap_size / h.heap_size_limit;
};

interface StoreSlice {
  /** product id → cached answer; null = asked, no row */
  prices: Map<string, CachedPrice | null>;
  /** barcode → file price; null = asked, not in the store's file */
  files: Map<string, FilePrice | null>;
}

interface Area {
  stores: Set<string>;
  builtAt: number;
  usedAt: number;
}

export interface SnapshotStats {
  areas: number;
  stores: number;
  rows: number;
  memoryMb: number;
  capMb: number;
  /** comparisons served without a database read / with one, since start */
  warm: number;
  cold: number;
  /** rows dropped because their store's prices changed, since start */
  invalidations: number;
  evictions: number;
  /** nothing new is kept (heap above 80 % of its limit), and for how long */
  paused: boolean;
  pausedSeconds: number;
  /** the oldest area's age (null: no area) */
  oldestAgeSeconds: number | null;
  /** comparisons served without a database read, of all (null: none yet) */
  hitRate: number | null;
}

/** one area as /v1/status lists it: an opaque id (not the location), its stores, age, held rows and idle time */
export interface SnapshotArea {
  id: string;
  radiusKm: number;
  stores: number;
  rows: number;
  ageSeconds: number;
  idleSeconds: number;
}

export class AreaSnapshots {
  private stores = new Map<string, StoreSlice>();
  /** least recently used first (a use moves an area to the end) */
  private areas = new Map<string, Area>();
  /** per store: bumped by every invalidation, so a read that raced a write never stores what it read */
  private generation = new Map<string, number>();
  private allGeneration = 0;
  private rows = 0;
  private counters = { warm: 0, cold: 0, invalidations: 0, evictions: 0 };
  private pausedSince: number | null = null;

  constructor(
    private opts: {
      memoryMb: number;
      idleMinutes: number;
      /** the snapshot's own database reads (prepared statements: the cold read is on the request path); else the caller's */
      readPrices?: (stores: string[], products: string[]) => Map<string, Map<string, CachedPrice>>;
      readFiles?: (stores: string[], barcodes: string[]) => Map<string, Map<string, FilePrice>>;
      /** the heap in use, as a share of its limit (tests); default: V8's statistics */
      heapUse?: () => number;
      now?: () => number;
    },
  ) {}

  /**
   * Takes the area of a comparison for its duration: the key (0.01° cell and radius), its stores registered, idle and oversized
   * areas dropped first. Returns the area's age, or null when it is new.
   */
  use(location: { lat: number; lng: number }, radiusKm: number, storeIds: readonly string[], nowMs: number): { key: string; ageMs: number | null } {
    const key = areaKey(location.lat, location.lng, radiusKm);
    let old = this.areas.get(key);
    if (old && nowMs - old.usedAt > this.opts.idleMinutes * 60_000) {
      this.drop(key);
      old = undefined;
    }
    const area = old ?? { stores: new Set<string>(), builtAt: nowMs, usedAt: nowMs };
    for (const id of storeIds) area.stores.add(id);
    area.usedAt = nowMs;
    this.areas.delete(key);
    this.areas.set(key, area);
    // the area in use is never dropped here, even when it alone is over the cap
    this.expire(nowMs, key);
    return { key, ageMs: old ? nowMs - old.builtAt : null };
  }

  /**
   * `price_cache` answers for every (store, product) pair, as `PriceCacheRepository.read` gives them (fresh maps: callers add to
   * them). Pairs not held are read with `read`, in one call, and kept. `fromDb` says whether the database was read.
   */
  async prices(storeIds: readonly string[], productIds: readonly string[], read: (stores: string[], products: string[]) => Promise<Map<string, Map<string, CachedPrice>>>) {
    const needStores = new Set<string>();
    const needProducts = new Set<string>();
    for (const s of storeIds) {
      const held = this.stores.get(s)?.prices;
      for (const p of productIds)
        if (!held?.has(p)) {
          needStores.add(s);
          needProducts.add(p);
        }
    }
    // rows answered but not kept: stores whose prices changed while the read was in flight (a fresh read of their own), and
    // everything read while paused
    const unkept = new Map<string, Map<string, CachedPrice>>();
    if (needStores.size) {
      const keep = !this.paused();
      const gens = this.generations(needStores);
      const got = this.opts.readPrices ? this.opts.readPrices([...needStores], [...needProducts]) : await read([...needStores], [...needProducts]);
      const changed: string[] = [];
      for (const s of needStores) {
        if (!this.unchanged(s, gens)) {
          changed.push(s);
          continue;
        }
        const rows = got.get(s);
        if (!keep) {
          unkept.set(s, rows ?? new Map());
          continue;
        }
        const slice = this.slice(s);
        for (const p of needProducts) if (!slice.prices.has(p)) this.hold(slice.prices, p, rows?.get(p) ?? null);
      }
      if (changed.length) {
        const fresh = this.opts.readPrices ? this.opts.readPrices(changed, [...productIds]) : await read(changed, [...productIds]);
        for (const s of changed) unkept.set(s, fresh.get(s) ?? new Map());
      }
    }
    const out = new Map<string, Map<string, CachedPrice>>();
    for (const s of storeIds) {
      const held = this.stores.get(s)?.prices;
      const extra = unkept.get(s);
      const m = new Map<string, CachedPrice>();
      for (const p of productIds) {
        const row = held?.has(p) ? held.get(p) : extra?.get(p);
        if (row) m.set(p, row);
      }
      // a store the cache knows nothing of is absent, as in the database read
      if (m.size) out.set(s, m);
    }
    this.counters[needStores.size ? 'cold' : 'warm']++;
    return { prices: out, fromDb: needStores.size > 0, dbStores: needStores.size };
  }

  /** file prices for every (store, barcode) pair, as `FilePriceSource.pricesAt` gives them; pairs not held are read and kept */
  files(storeIds: readonly string[], barcodes: readonly string[], read: (stores: string[], barcodes: string[]) => Map<string, Map<string, FilePrice>>) {
    const needStores = new Set<string>();
    const needCodes = new Set<string>();
    for (const s of storeIds) {
      const held = this.stores.get(s)?.files;
      for (const b of barcodes)
        if (!held?.has(b)) {
          needStores.add(s);
          needCodes.add(b);
        }
    }
    let unkept: Map<string, Map<string, FilePrice>> | null = null;
    if (needStores.size) {
      const got = (this.opts.readFiles ?? read)([...needStores], [...needCodes]);
      if (this.paused()) unkept = got;
      else
        for (const s of needStores) {
          const slice = this.slice(s);
          const rows = got.get(s);
          for (const b of needCodes) if (!slice.files.has(b)) this.hold(slice.files, b, rows?.get(b) ?? null);
        }
    }
    const out = new Map<string, Map<string, FilePrice>>();
    for (const s of storeIds) {
      const held = this.stores.get(s)?.files;
      const m = new Map<string, FilePrice>();
      for (const b of barcodes) {
        const row = held?.has(b) ? held.get(b) : unkept?.get(s)?.get(b);
        if (row) m.set(b, row);
      }
      if (m.size) out.set(s, m);
    }
    return { prices: out, fromDb: needStores.size > 0 };
  }

  /** these stores' prices changed (or every store's): their rows are dropped, and a read in flight for them keeps nothing */
  invalidate(change: PriceChange) {
    if (change === 'all') {
      this.counters.invalidations += this.stores.size;
      this.stores.clear();
      this.generation.clear();
      this.allGeneration++;
      this.rows = 0;
      return;
    }
    for (const id of change) {
      this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
      const slice = this.stores.get(id);
      if (!slice) continue;
      this.rows -= slice.prices.size + slice.files.size;
      this.stores.delete(id);
      this.counters.invalidations++;
    }
  }

  stats(nowMs = this.opts.now?.() ?? Date.now()): SnapshotStats {
    const paused = this.paused(nowMs);
    let oldest: number | null = null;
    for (const a of this.areas.values()) oldest = Math.min(oldest ?? a.builtAt, a.builtAt);
    const served = this.counters.warm + this.counters.cold;
    return {
      areas: this.areas.size,
      stores: this.stores.size,
      rows: this.rows,
      memoryMb: Math.round(((this.rows * ROW_BYTES) / 1048576) * 10) / 10,
      capMb: this.opts.memoryMb,
      ...this.counters,
      paused,
      pausedSeconds: paused && this.pausedSince !== null ? Math.round((nowMs - this.pausedSince) / 1000) : 0,
      oldestAgeSeconds: oldest === null ? null : Math.round((nowMs - oldest) / 1000),
      hitRate: served ? Math.round((this.counters.warm / served) * 1000) / 1000 : null,
    };
  }

  /** the areas held, most recently used first; the id is a hash of the area key, so no location is shown */
  areaList(nowMs = this.opts.now?.() ?? Date.now()): SnapshotArea[] {
    return [...this.areas]
      .reverse()
      .map(([key, a]) => {
        let rows = 0;
        for (const s of a.stores) {
          const slice = this.stores.get(s);
          if (slice) rows += slice.prices.size + slice.files.size;
        }
        return {
          id: createHash('sha256').update(key).digest('hex').slice(0, 10),
          radiusKm: Number(key.split(',r').at(-1)) || 0,
          stores: a.stores.size,
          rows,
          ageSeconds: Math.round((nowMs - a.builtAt) / 1000),
          idleSeconds: Math.round((nowMs - a.usedAt) / 1000),
        };
      });
  }

  /** heap above 80 % of its limit: nothing new is kept; the time it started is remembered for health */
  private paused(nowMs = this.opts.now?.() ?? Date.now()): boolean {
    const over = (this.opts.heapUse ?? heapUse)() > PAUSE_AT;
    if (!over) this.pausedSince = null;
    else this.pausedSince ??= nowMs;
    return over;
  }

  /** drops idle areas, then the least recently used while over the memory cap (never `keep`), and the stores no area holds */
  private expire(nowMs: number, keep: string) {
    const idleMs = this.opts.idleMinutes * 60_000;
    const capRows = (this.opts.memoryMb * 1048576) / ROW_BYTES;
    for (const [key, a] of [...this.areas]) {
      if (key === keep) continue;
      if (nowMs - a.usedAt <= idleMs && this.rows <= capRows) break;
      this.drop(key);
    }
  }

  private drop(key: string) {
    const a = this.areas.get(key);
    if (!a) return;
    this.areas.delete(key);
    this.counters.evictions++;
    const held = new Set<string>();
    for (const other of this.areas.values()) for (const s of other.stores) held.add(s);
    for (const s of a.stores)
      if (!held.has(s)) {
        const slice = this.stores.get(s);
        if (slice) this.rows -= slice.prices.size + slice.files.size;
        this.stores.delete(s);
      }
  }

  private slice(storeId: string): StoreSlice {
    return this.stores.get(storeId) ?? this.stores.set(storeId, { prices: new Map(), files: new Map() }).get(storeId)!;
  }

  private hold<T>(m: Map<string, T>, key: string, value: T) {
    m.set(key, value);
    this.rows++;
  }

  private generations(stores: Iterable<string>) {
    return { all: this.allGeneration, per: new Map([...stores].map((s) => [s, this.generation.get(s) ?? 0])) };
  }

  private unchanged(store: string, g: { all: number; per: Map<string, number> }) {
    return g.all === this.allGeneration && (this.generation.get(store) ?? 0) === g.per.get(store);
  }
}

/** the snapshots of one database, kept in step with its price changes (both the Kysely instance and the raw handle emit them) */
export function areaSnapshots(env: { SNAPSHOT_MEMORY_MB: number; SNAPSHOT_IDLE_MINUTES: number }, db: { db: object; raw: Database }, extra: { heapUse?: () => number; now?: () => number } = {}): AreaSnapshots {
  const prices = db.raw.prepare(
    'SELECT store_id, product_id, price, match_kind, item_code, item_name, fetched_at FROM price_cache WHERE store_id IN (SELECT value FROM json_each(?)) AND product_id IN (SELECT value FROM json_each(?))',
  );
  const files = db.raw.prepare('SELECT store_id, barcode, price, price_updated_at FROM store_prices WHERE store_id IN (SELECT value FROM json_each(?)) AND barcode IN (SELECT value FROM json_each(?))');
  const snaps = new AreaSnapshots({
    memoryMb: env.SNAPSHOT_MEMORY_MB,
    idleMinutes: env.SNAPSHOT_IDLE_MINUTES,
    ...extra,
    // the same rows, in the same shape, as PriceCacheRepository.read and PriceFileRepository.pricesAt
    readPrices: (stores, products) => {
      const out = new Map<string, Map<string, CachedPrice>>();
      for (const r of prices.all(JSON.stringify(stores), JSON.stringify(products)) as Array<{ store_id: string; product_id: string; price: number | null; match_kind: CachedPrice['matchKind']; item_code: string | null; item_name: string | null; fetched_at: string }>)
        (out.get(r.store_id) ?? out.set(r.store_id, new Map()).get(r.store_id)!).set(r.product_id, { storeId: r.store_id, productId: r.product_id, price: r.price, matchKind: r.match_kind, itemCode: r.item_code, itemName: r.item_name, fetchedAt: new Date(r.fetched_at) });
      return out;
    },
    readFiles: (stores, barcodes) => {
      const out = new Map<string, Map<string, FilePrice>>();
      for (const r of files.all(JSON.stringify(stores), JSON.stringify(barcodes)) as Array<{ store_id: string; barcode: string; price: number; price_updated_at: string | null }>)
        (out.get(r.store_id) ?? out.set(r.store_id, new Map()).get(r.store_id)!).set(r.barcode, { price: r.price, priceUpdatedAt: r.price_updated_at });
      return out;
    },
  });
  onPriceChange(db.db, (c) => snaps.invalidate(c));
  onPriceChange(db.raw, (c) => snaps.invalidate(c));
  return snaps;
}
