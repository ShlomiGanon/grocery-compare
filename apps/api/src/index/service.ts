import type { Database } from 'better-sqlite3';
import { buildFilesSegment, buildPriceIlSegment, productIndex, type StoreSegment } from './segment';
import { AreaSnapshot } from './snapshot';

/**
 * Keeps store segments and warm area snapshots current (docs/PHASE11_LAYER2_DESIGN.md, section 5). Work happens in the background on
 * events, never on the request path. Each event rebuilds only what it touches:
 *
 * | event | work |
 * |---|---|
 * | `store-prices-changed` (Layer 1 applied a full or delta file) | that store's segment, if the store is served from files |
 * | `store-promotions-changed` (Phase 10 replaced a store's promotions) | that store's segment flags (the files segment is rebuilt) |
 * | `price-cache-written` (the PriceIL fetcher wrote rows) | those stores' segments, if they are served from PriceIL |
 * | `registry-changed` (learning or a merge) | nothing at once; with merges, the segments holding the merged products are rebuilt lazily |
 * | `chain-source-changed` | that chain's segments in the warm areas, from the other source |
 *
 * After a rebuild, every warm snapshot holding the store swaps in a new snapshot (AreaSnapshot.withSegment). Nothing here is wired
 * into the running API yet: snapshots are built only when Layer 3's FAST_ENGINE is not off (Layer 2, section 9).
 */

export type IndexEvent =
  | { type: 'store-prices-changed'; storeId: string }
  | { type: 'store-promotions-changed'; storeId: string }
  | { type: 'price-cache-written'; storeIds: readonly string[] }
  | { type: 'registry-changed'; mergedProductIds?: readonly string[] }
  | { type: 'chain-source-changed'; chainId: string };

export interface SegmentIndexDeps {
  raw: Database;
  /** where a store's prices come from now (Layer 1's per-store decision) */
  sourceOf: (store: { id: string; chainId: string }) => 'files' | 'priceil';
  /** S1's age limit, for a files segment's validUntil */
  maxAgeHours: number;
  /** PRICE_CACHE_TTL_HOURS, for a PriceIL segment's validUntil */
  ttlHours: number;
}

export class SegmentIndex {
  private segments = new Map<string, StoreSegment>();
  private stale = new Set<string>();
  private areas = new Map<string, AreaSnapshot>();
  private index: ((productId: string) => number | undefined) | null = null;
  /** segment builds so far, per store (diagnostics and tests) */
  readonly builds = new Map<string, number>();

  constructor(private d: SegmentIndexDeps) {}

  private chainOf(storeId: string) {
    return this.d.raw.prepare('SELECT chain_id FROM stores WHERE id = ?').pluck().get(storeId) as string | undefined;
  }

  private build(storeId: string): StoreSegment | null {
    const chainId = this.chainOf(storeId);
    if (!chainId) return null;
    this.index ??= productIndex(this.d.raw);
    this.builds.set(storeId, (this.builds.get(storeId) ?? 0) + 1);
    const seg =
      this.d.sourceOf({ id: storeId, chainId }) === 'files'
        ? (buildFilesSegment(this.d.raw, storeId, this.index, { maxAgeHours: this.d.maxAgeHours })?.segment ?? null)
        : buildPriceIlSegment(this.d.raw, storeId, this.index, { ttlHours: this.d.ttlHours });
    const out = seg ?? { storeId, chainId, source: 'priceil' as const, version: 'empty', validUntil: 0, products: new Int32Array(), price: new Float32Array(), flags: new Uint8Array(), updatedAt: new Uint32Array() };
    this.segments.set(storeId, out);
    this.stale.delete(storeId);
    return out;
  }

  /** a store's current segment: built on first use, or again when marked stale */
  segment(storeId: string): StoreSegment | null {
    const s = this.segments.get(storeId);
    return s && !this.stale.has(storeId) ? s : this.build(storeId);
  }

  /** builds (or returns) an area's snapshot from its stores, nearest first, with their cell-centre distances */
  warm(key: string, stores: ReadonlyArray<{ id: string; centreKm: number }>, now: number): AreaSnapshot {
    const segs = stores.map((s) => this.segment(s.id)).filter((s): s is StoreSegment => !!s);
    const km = Float32Array.from(stores.filter((s) => this.segments.has(s.id)).map((s) => s.centreKm));
    const snap = AreaSnapshot.build(key, segs, km, now);
    this.areas.set(key, snap);
    return snap;
  }

  snapshot(key: string): AreaSnapshot | undefined {
    return this.areas.get(key);
  }

  /** drops a cold area (Layer 3's LRU); segments no warm area holds are dropped with it */
  evict(key: string) {
    this.areas.delete(key);
    const held = new Set([...this.areas.values()].flatMap((a) => a.stores.map((s) => s.storeId)));
    for (const id of [...this.segments.keys()]) if (!held.has(id)) this.segments.delete(id);
  }

  private inWarmArea(storeId: string) {
    for (const a of this.areas.values()) if (a.storeIndex(storeId) >= 0) return true;
    return false;
  }

  /** rebuild one store's segment and swap it into every warm snapshot holding it */
  private refresh(storeId: string) {
    if (!this.inWarmArea(storeId)) {
      this.segments.delete(storeId); // rebuilt on next use
      return;
    }
    const seg = this.build(storeId);
    if (!seg) return;
    for (const [key, a] of this.areas) if (a.storeIndex(storeId) >= 0) this.areas.set(key, a.withSegment(seg));
  }

  handle(e: IndexEvent) {
    switch (e.type) {
      case 'store-prices-changed':
      case 'store-promotions-changed': {
        const seg = this.segments.get(e.storeId);
        // only a store served from files has segments built from store_prices
        if (seg?.source === 'files' || (!seg && this.inWarmArea(e.storeId))) this.refresh(e.storeId);
        break;
      }
      case 'price-cache-written':
        for (const id of e.storeIds) if (this.segments.get(id)?.source === 'priceil') this.refresh(id);
        break;
      case 'registry-changed': {
        this.index = null; // new products: product indexes are append-only, so built segments stay valid
        const merged = new Set(e.mergedProductIds ?? []);
        if (!merged.size) break;
        // segments built before the merge hold the merged product's own index (its rowid), not the product it now points to
        const rowid = this.d.raw.prepare('SELECT rowid FROM products WHERE id = ?').pluck();
        const hit = new Set([...merged].map((id) => rowid.get(id) as number | undefined).filter((x): x is number => x !== undefined));
        for (const [id, seg] of this.segments) if (seg.products.some((p) => hit.has(p))) this.stale.add(id);
        for (const id of this.stale) if (this.inWarmArea(id)) this.refresh(id);
        break;
      }
      case 'chain-source-changed':
        for (const [id, seg] of [...this.segments]) if (seg.chainId === e.chainId) this.refresh(id);
        break;
    }
  }
}
