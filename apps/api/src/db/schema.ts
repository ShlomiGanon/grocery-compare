import type { Generated, Kysely } from 'kysely';

/** Kysely table types (SQLite). Booleans are 0/1 integers, timestamps ISO-8601 text, JSON is text. */
export interface ChainsTable {
  id: string;
  name_he: string;
}
export interface StoresTable {
  id: string;
  chain_id: string;
  name: string;
  address: Generated<string>;
  city: Generated<string>;
  /** NULL exactly when loc_precision is 'unknown' (enforced by CHECK constraints) */
  lat: number | null;
  lng: number | null;
  synced_at: Generated<string>;
  loc_precision: Generated<'exact' | 'address' | 'city' | 'manual' | 'unknown'>;
  address_key: string | null;
}
export interface StoreLocationOverridesTable {
  store_id: string;
  lat: number;
  lng: number;
  note: string | null;
  updated_at: Generated<string>;
}
export interface SyncStateTable {
  key: string;
  value: string;
  updated_at: Generated<string>;
}
export interface GeocodeCacheTable {
  query: string;
  lat: number | null;
  lng: number | null;
  found: number;
  source: string | null;
  updated_at: Generated<string>;
}
export interface UsersTable {
  id: string;
  email: string | null;
  password_hash: string | null;
  is_anonymous: Generated<number>;
  preferences: Generated<string>; // JSON text
  auth_provider: string | null;
  auth_subject: string | null;
  created_at: Generated<string>;
}
export interface BasketsTable {
  id: string;
  owner_id: string;
  name: string;
  items: Generated<string>; // JSON text
  updated_at: Generated<string>;
}
export interface ProductsTable {
  id: string;
  gtin: string | null;
  name_he: string;
  brand: string | null;
  category: string;
  size_value: number | null;
  size_unit: 'kg' | 'l' | 'unit' | null;
  is_weighted: Generated<number>;
  match_key: string | null;
  search_text: string;
  merged_into: string | null;
  created_at: Generated<string>;
}
export interface ProductAliasesTable {
  chain_id: string;
  chain_item_code: string;
  product_id: string;
  chain_name: string;
  first_seen: Generated<string>;
  last_seen: Generated<string>;
}

export interface PriceCacheTable {
  store_id: string;
  product_id: string;
  /** source units (per unit, or per 100 g for weighted products); NULL = not carried */
  price: number | null;
  match_kind: 'exact' | 'name' | 'borrowed' | 'missing';
  item_code: string | null;
  item_name: string | null;
  fetched_at: string;
}
export interface FetchJobsTable {
  store_id: string;
  basket_hash: string;
  product_ids: string; // JSON array of product ids
  priority: Generated<number>;
  status: Generated<'queued' | 'running' | 'done' | 'failed'>;
  next_run_at: string;
  attempts: Generated<number>;
  last_error: string | null;
  updated_at: Generated<string>;
}
export interface CompareLogTable {
  id: Generated<number>;
  product_ids: string; // JSON array
  lat: number;
  lng: number;
  radius_km: number;
  compared_at: string;
}
export interface DB {
  price_cache: PriceCacheTable;
  fetch_jobs: FetchJobsTable;
  compare_log: CompareLogTable;
  chains: ChainsTable;
  stores: StoresTable;
  users: UsersTable;
  baskets: BasketsTable;
  products: ProductsTable;
  product_aliases: ProductAliasesTable;
  sync_state: SyncStateTable;
  geocode_cache: GeocodeCacheTable;
  store_location_overrides: StoreLocationOverridesTable;
}

export type Db = Kysely<DB>;
