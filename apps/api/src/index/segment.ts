import type { Database } from 'better-sqlite3';
import { aliasCodeOf } from '../catalog/learn';

/**
 * Per-store price segments (docs/PHASE11_LAYER2_DESIGN.md, section 3): one immutable, column-wise object per store, replaced as a
 * whole when the store's data changes, and shared by every area snapshot that contains the store. Built in the background, never on
 * the request path.
 *
 * Products are keyed by the registry's product index: the canonical product's SQLite rowid, which only grows (products are never
 * deleted, and a merge redirects to an existing product).
 */

export const FLAG_WEIGHTED = 1;
export const FLAG_PROMO = 2;
export const FLAG_CLUB = 4;
/** bits 4–5: PriceIL match kind */
export const MATCH_SHIFT = 4;
export const MATCH_KINDS = ['exact', 'name', 'borrowed'] as const;

export interface StoreSegment {
  storeId: string;
  chainId: string;
  source: 'files' | 'priceil';
  /** files: the store's full file id and newest delta time; PriceIL: max(fetched_at) and row count */
  version: string;
  /** epoch ms: files = newest file's published_at + the S1 age limit; PriceIL = oldest row's fetched_at + PRICE_CACHE_TTL_HOURS */
  validUntil: number;
  /** registry product index, ascending (binary-searchable) */
  products: Int32Array;
  /** regular price per unit, or per kg when weighted (the engine's unit); NaN = PriceIL says the store does not carry it */
  price: Float32Array;
  /** bit 0 weighted, bit 1 simple promotion, bit 2 simple club price, bits 4–5 PriceIL match kind */
  flags: Uint8Array;
  /** epoch seconds of the price's last change (files: PriceUpdateTime, else the file's time; PriceIL: fetched_at) */
  updatedAt: Uint32Array;
}

const secs = (iso: string | null | undefined) => (iso ? Math.floor(Date.parse(iso) / 1000) : 0);

function columns(storeId: string, chainId: string, source: StoreSegment['source'], version: string, validUntil: number, rows: Array<{ p: number; price: number; flags: number; at: number }>): StoreSegment {
  rows.sort((a, b) => a.p - b.p);
  const out: StoreSegment = { storeId, chainId, source, version, validUntil, products: new Int32Array(rows.length), price: new Float32Array(rows.length), flags: new Uint8Array(rows.length), updatedAt: new Uint32Array(rows.length) };
  rows.forEach((r, i) => {
    out.products[i] = r.p;
    out.price[i] = r.price;
    out.flags[i] = r.flags;
    out.updatedAt[i] = r.at;
  });
  return out;
}

/** the canonical product index of every product id (merged products → the product they were merged into) */
export function productIndex(raw: Database): (productId: string) => number | undefined {
  const rows = raw
    .prepare(
      `WITH RECURSIVE canon(id, target, depth) AS (
         SELECT id, id, 0 FROM products
         UNION ALL SELECT c.id, p.merged_into, c.depth + 1 FROM canon c JOIN products p ON p.id = c.target WHERE p.merged_into IS NOT NULL AND c.depth < 20)
       SELECT c.id AS id, t.rowid AS idx FROM canon c JOIN products t ON t.id = c.target WHERE t.merged_into IS NULL`,
    )
    .all() as Array<{ id: string; idx: number }>;
  const m = new Map(rows.map((r) => [r.id, r.idx]));
  return (id) => m.get(id);
}

/**
 * A files store's segment: its store_prices rows, each barcode resolved to a product through the chain's registry aliases (Layer 2
 * learning). Rows the registry has not learned yet are left out and counted. Null when the store holds no file prices.
 */
export function buildFilesSegment(raw: Database, storeId: string, index: (productId: string) => number | undefined, opts: { maxAgeHours: number }): { segment: StoreSegment; unresolved: number } | null {
  const st = raw.prepare('SELECT chain_id AS chainId, full_file_id AS fullFileId, full_published_at AS fullAt, delta_published_at AS deltaAt FROM store_price_state WHERE store_id = ?').get(storeId) as
    | { chainId: string; fullFileId: number; fullAt: string; deltaAt: string | null }
    | undefined;
  if (!st) return null;
  const items = raw
    .prepare(
      `SELECT sp.barcode, sp.price, sp.price_updated_at AS updatedAt, sp.promo_price IS NOT NULL AS promo, sp.club_price IS NOT NULL AS club,
              coalesce(ci.is_weighted, 0) AS weighted, coalesce(ci.internal_code, 0) AS internal
       FROM store_prices sp LEFT JOIN chain_items ci ON ci.chain_id = ? AND ci.barcode = sp.barcode
       WHERE sp.store_id = ?`,
    )
    .all(st.chainId, storeId) as Array<{ barcode: string; price: number; updatedAt: string | null; promo: number; club: number; weighted: number; internal: number }>;
  const alias = raw.prepare('SELECT product_id FROM product_aliases WHERE chain_id = ? AND chain_item_code = ?').pluck();
  const newest = [st.fullAt, st.deltaAt].filter((x): x is string => !!x).sort().at(-1)!;
  const fileAt = secs(newest);
  const rows: Array<{ p: number; price: number; flags: number; at: number }> = [];
  const seen = new Set<number>();
  let unresolved = 0;
  for (const it of items) {
    const pid = alias.get(st.chainId, aliasCodeOf(it.barcode, !!it.internal).code) as string | undefined;
    const p = pid ? index(pid) : undefined;
    if (p === undefined || seen.has(p)) {
      if (p === undefined) unresolved++;
      continue;
    }
    seen.add(p);
    const weighted = !!it.weighted;
    rows.push({ p, price: weighted ? it.price * 10 : it.price, flags: (weighted ? FLAG_WEIGHTED : 0) | (it.promo ? FLAG_PROMO : 0) | (it.club ? FLAG_CLUB : 0), at: secs(it.updatedAt) || fileAt });
  }
  const validUntil = Date.parse(newest) + opts.maxAgeHours * 3_600_000;
  return { segment: columns(storeId, st.chainId, 'files', `${st.fullFileId}|${st.deltaAt ?? ''}`, validUntil, rows), unresolved };
}

/**
 * A PriceIL store's segment: its price_cache rows (products users asked about). A row saying the store does not carry the product
 * is kept with a NaN price; a product never asked about is absent. Null when the cache has nothing for the store.
 */
export function buildPriceIlSegment(raw: Database, storeId: string, index: (productId: string) => number | undefined, opts: { ttlHours: number }): StoreSegment | null {
  const chainId = raw.prepare('SELECT chain_id FROM stores WHERE id = ?').pluck().get(storeId) as string | undefined;
  const items = raw
    .prepare(
      `SELECT pc.product_id AS productId, pc.price, pc.match_kind AS kind, pc.fetched_at AS fetchedAt, p.is_weighted AS weighted
       FROM price_cache pc JOIN products p ON p.id = pc.product_id WHERE pc.store_id = ?`,
    )
    .all(storeId) as Array<{ productId: string; price: number | null; kind: 'exact' | 'name' | 'borrowed' | 'missing'; fetchedAt: string; weighted: number }>;
  if (!chainId || !items.length) return null;
  const rows: Array<{ p: number; price: number; flags: number; at: number }> = [];
  const seen = new Set<number>();
  let oldest = Infinity;
  let newest = '';
  for (const it of items) {
    const p = index(it.productId);
    if (p === undefined || seen.has(p)) continue;
    seen.add(p);
    oldest = Math.min(oldest, Date.parse(it.fetchedAt));
    if (it.fetchedAt > newest) newest = it.fetchedAt;
    const weighted = !!it.weighted;
    const carried = it.kind !== 'missing' && it.price !== null;
    const kind = carried ? MATCH_KINDS.indexOf(it.kind as (typeof MATCH_KINDS)[number]) : 0;
    rows.push({ p, price: carried ? (weighted ? it.price! * 10 : it.price!) : NaN, flags: (weighted ? FLAG_WEIGHTED : 0) | (kind << MATCH_SHIFT), at: secs(it.fetchedAt) });
  }
  return columns(storeId, chainId, 'priceil', `${newest}|${rows.length}`, oldest + opts.ttlHours * 3_600_000, rows);
}

/** the row of a product in a segment, or -1 */
export function find(seg: StoreSegment, product: number): number {
  let lo = 0;
  let hi = seg.products.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = seg.products[mid];
    if (v === product) return mid;
    if (v < product) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** the products a store carries: every row of a files segment; the rows with a price in a PriceIL segment */
export function carried(seg: StoreSegment): number[] {
  const out: number[] = [];
  for (let i = 0; i < seg.products.length; i++) if (!Number.isNaN(seg.price[i])) out.push(seg.products[i]);
  return out;
}
