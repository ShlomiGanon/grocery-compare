import { carried, type StoreSegment } from './segment';

/**
 * Area snapshots (docs/PHASE11_LAYER2_DESIGN.md, section 4): the stores a comparison considers around a 1 km cell, their segments,
 * the area's product universe and a coverage bitset per product (which of the area's stores carry it). Immutable: replacing a store's
 * segment gives a new snapshot (section 5), so a comparison holding the old one never sees half an update.
 */

/** the cell a point falls in: lat and lng rounded to 0.01° (about 1 km), plus the radius */
export const areaKey = (lat: number, lng: number, radiusKm: number) => `${lat.toFixed(2)},${lng.toFixed(2)},r${radiusKm}`;

const popcount = (x: number) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

export class AreaSnapshot {
  /** words per product row: ceil(stores / 32) */
  readonly words: number;

  private constructor(
    readonly key: string,
    readonly builtAt: number,
    /** the area's stores, nearest first */
    readonly stores: readonly StoreSegment[],
    /** distance in km from the cell centre to each store (index-aligned with `stores`) */
    readonly centreKm: Float32Array,
    /** registry product index → dense area index; only grows */
    readonly universe: ReadonlyMap<number, number>,
    /** universe.size × words, row-major: bit s of row u = store s carries product u */
    readonly carriedBy: Uint32Array,
    /** per area product: stores carrying it */
    readonly carriedCount: Uint16Array,
    /** universe size at the last full build (a snapshot grown by more than 20 % is rebuilt whole) */
    readonly builtUniverse: number,
  ) {
    this.words = Math.max(1, Math.ceil(stores.length / 32));
  }

  /** segment versions the snapshot holds, per store */
  get versions(): Map<string, string> {
    return new Map(this.stores.map((s) => [s.storeId, s.version]));
  }

  static build(key: string, stores: readonly StoreSegment[], centreKm: Float32Array, now: number): AreaSnapshot {
    if (stores.length > 0xffff) throw new Error('an area holds at most 65,535 stores');
    const universe = new Map<number, number>();
    const lists = stores.map((s) => carried(s));
    for (const l of lists) for (const p of l) if (!universe.has(p)) universe.set(p, universe.size);
    const words = Math.max(1, Math.ceil(stores.length / 32));
    const bits = new Uint32Array(universe.size * words);
    const count = new Uint16Array(universe.size);
    lists.forEach((l, s) => {
      for (const p of l) {
        const u = universe.get(p)!;
        bits[u * words + (s >>> 5)] |= 1 << (s & 31);
        count[u]++;
      }
    });
    return new AreaSnapshot(key, now, stores, centreKm, universe, bits, count, universe.size);
  }

  /** index of a store in the area, or -1 */
  storeIndex(storeId: string): number {
    return this.stores.findIndex((s) => s.storeId === storeId);
  }

  /**
   * A new snapshot with one store's segment replaced (section 5): that store's column is cleared and set again from the new segment;
   * new products are appended to the universe; other stores' bits are untouched. This snapshot is left as it was.
   */
  withSegment(seg: StoreSegment): AreaSnapshot {
    const s = this.storeIndex(seg.storeId);
    if (s < 0) throw new Error(`store ${seg.storeId} is not in area ${this.key}`);
    const now = carried(seg);
    const universe = new Map(this.universe);
    for (const p of now) if (!universe.has(p)) universe.set(p, universe.size);
    const w = this.words;
    const bits = new Uint32Array(universe.size * w);
    bits.set(this.carriedBy);
    const count = new Uint16Array(universe.size);
    count.set(this.carriedCount);
    const word = s >>> 5;
    const mask = 1 << (s & 31);
    for (let u = 0; u < this.universe.size; u++)
      if (bits[u * w + word] & mask) {
        bits[u * w + word] &= ~mask;
        count[u]--;
      }
    for (const p of now) {
      const u = universe.get(p)!;
      bits[u * w + word] |= mask;
      count[u]++;
    }
    const stores = this.stores.slice();
    stores[s] = seg;
    return new AreaSnapshot(this.key, this.builtAt, stores, this.centreKm, universe, bits, count, this.builtUniverse);
  }

  /** the universe has grown by more than 20 % since the last full build: rebuild it whole in the background */
  get needsCompaction(): boolean {
    return this.universe.size > this.builtUniverse * 1.2;
  }

  /**
   * Coverage of a basket (registry product indexes): `all` = bitset of the stores carrying every product (the AND of the rows),
   * `missing` = per store, how many of the products it lacks. A product outside the universe is carried nowhere.
   */
  coverage(products: readonly number[]): { all: Uint32Array; missing: Uint16Array } {
    const w = this.words;
    const all = new Uint32Array(w);
    const n = this.stores.length;
    for (let k = 0; k < w; k++) all[k] = k === w - 1 && n % 32 ? (1 << n % 32) - 1 : n ? 0xffffffff : 0;
    const missing = new Uint16Array(n);
    for (const p of products) {
      const u = this.universe.get(p);
      for (let k = 0; k < w; k++) {
        const row = u === undefined ? 0 : this.carriedBy[u * w + k];
        all[k] &= row;
        // stores of this word lacking the product
        let lack = ~row & (k === w - 1 && n % 32 ? (1 << n % 32) - 1 : 0xffffffff);
        while (lack) {
          const b = 31 - Math.clz32(lack & -lack);
          missing[k * 32 + b]++;
          lack &= lack - 1;
        }
      }
    }
    return { all, missing };
  }

  /** store indexes set in a bitset */
  static members(bits: Uint32Array): number[] {
    const out: number[] = [];
    bits.forEach((word, k) => {
      let x = word;
      while (x) {
        const b = 31 - Math.clz32(x & -x);
        out.push(k * 32 + b);
        x &= x - 1;
      }
    });
    return out;
  }

  /** stores carrying a product (popcount of its row), for search ranking; 0 outside the universe */
  carriedIn(product: number): number {
    const u = this.universe.get(product);
    return u === undefined ? 0 : this.carriedCount[u];
  }

  /** popcount check of one row (tests and diagnostics) */
  rowCount(product: number): number {
    const u = this.universe.get(product);
    if (u === undefined) return 0;
    let c = 0;
    for (let k = 0; k < this.words; k++) c += popcount(this.carriedBy[u * this.words + k]);
    return c;
  }
}
