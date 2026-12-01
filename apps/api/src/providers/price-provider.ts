import type { Club } from '@grocery/shared';
import type { SourceItem } from '../catalog/registry';
import type { Promo } from '../engine/types';

export interface ChainInfo {
  id: string;
  nameHe: string;
}

/** A branch as delivered by a source. Synced into PostGIS (hybrid mode) for geo queries. */
export interface ProviderStore {
  id: string; // internal id: "<chainId>:<providerStoreId>"
  chainId: string;
  name: string;
  address: string;
  city: string;
  /** null when the source delivers no (valid) coordinates: the store sync then locates the store itself */
  lat: number | null;
  lng: number | null;
  /** exact (default) = coordinates from the source; the other precisions are set by the store sync */
  precision?: 'exact' | 'address' | 'city' | 'manual' | 'unknown';
}

/**
 * A store placed by the store sync, ready for the database. lat/lng are null exactly when precision is 'unknown' (no coordinates,
 * address, city or postcode anywhere): such stores are kept, never dropped or given made-up coordinates.
 */
export type LocatedStore = ProviderStore & { addressKey?: string | null };

/** A price in the CHAIN's own vocabulary (item code). The data layer maps codes → stable product ids. */
export interface SourceQuote {
  storeId: string;
  itemCode: string;
  /** shekels incl. VAT; per unit, or per kg when weighted */
  price: number;
  priceUpdatedAt: Date;
}

/** Promotions as delivered: `productIds` of the engine Promo hold the chain's ITEM CODES here. */
export interface SourcePromo {
  storeId: string;
  promo: Promo;
}

/**
 * Everything the server needs from a price source. Providers speak ONLY in chain item codes;
 * identity (stable product ids, renames, barcode matching) is handled by the ProductRegistry,
 * and money is shekels INCLUDING VAT.
 *
 * Failure contract: getPrices/getPromotions are called PER CHAIN. They may throw; the caller
 * isolates failures so one chain failing never breaks the comparison.
 *
 * If the real source turns out to be file-based (e.g. published price files), implement
 * `listCatalog` / `getPrices` on top of an ingestion job that writes to Postgres — the registry,
 * engine and API do not change.
 */
export interface PriceProvider {
  readonly name: string;
  listChains(): Promise<ChainInfo[]>;
  listClubs(): Promise<Club[]>;
  /** Full store list for syncing into PostGIS. */
  listStores(): Promise<ProviderStore[]>;
  /** Every item every chain sells (code, barcode, name, size…) for matching into the registry. */
  listCatalog(): Promise<SourceItem[]>;
  getPrices(chainId: string, storeIds: string[], itemCodes: string[]): Promise<SourceQuote[]>;
  getPromotions(chainId: string, storeIds: string[], itemCodes: string[]): Promise<SourcePromo[]>;
}

/* ------------------------------------------------------------------------------------------ */
/* Basket-style sources (PriceIL): compare a whole basket in one call instead of fetching      */
/* prices per chain. Such sources have no promotion / loyalty-club data.                        */
/* ------------------------------------------------------------------------------------------ */

/** A product as the source identifies it: a product group (maps different barcodes to one product) or a single barcode. */
export type BasketRef = { kind: 'group'; id: number } | { kind: 'barcode'; code: string };

/** One store of the nationwide comparison. `missing` entries are barcodes or `group:<id>`. Totals ignore quantities. */
export interface BasketCompareRow {
  storeId: string;
  total: number;
  found: number;
  missing: string[];
}

export interface BasketTotalItem {
  itemCode: string;
  name: string;
  /** shekels; per unit, or per 100 g for weighted items */
  price: number;
  /** null = exact barcode in this store, name = matched by name, chain = borrowed from another branch of the chain */
  fallback: 'name' | 'chain' | null;
}
export interface BasketTotal {
  storeId: string;
  total: number;
  found: number;
  missing: string[];
  items: BasketTotalItem[];
}

/** how urgent a source call is and (for breakdowns) where its final answer goes, see PriceIlClient CallOptions */
export interface SourceCallOptions {
  urgency?: { level: number };
  /** the whole call including background retries; not called for cache hits */
  onFinal?: (final: Promise<BasketTotal>) => void;
}

export interface BasketPriceProvider extends PriceProvider {
  readonly capabilities: { basketCompare: true; promotions: false; clubs: false };
  /** product-group search (or exact barcode) in the source; results enter the registry through `resolve` */
  searchProducts(q: string, limit: number): Promise<SourceItem[]>;
  compareBasket(refs: BasketRef[], opts?: SourceCallOptions): Promise<BasketCompareRow[]>;
  basketTotal(storeId: string, refs: BasketRef[], opts?: SourceCallOptions): Promise<BasketTotal>;
  /** background work waits here until `reserve` requests are free, leaving room for interactive compares */
  waitForCapacity?(reserve: number): Promise<void>;
  /** HTTP requests made so far (cache hits excluded), for per-compare accounting */
  requestCount?(): number;
  /** product details by barcode (name, pack size from the source's own fields); null when unknown */
  productDetails(barcode: string, opts?: SourceCallOptions): Promise<{ name: string; size: { value: number; unit: 'kg' | 'l' | 'unit' } | null } | null>;
}

export const isBasketProvider = (p: PriceProvider): p is BasketPriceProvider => (p as Partial<BasketPriceProvider>).capabilities?.basketCompare === true;
