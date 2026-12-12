import { sql } from 'drizzle-orm';
import { foreignKey, index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Mirror of the tables the hand-written migrations 001-008 create, for typed joins from new code (docs/PHASE11_LAYER1_DESIGN.md,
 * section 8). Produced by `drizzle-kit pull` against a scratch database built from 001-008 (never the real one) and reviewed:
 *
 * - CHECK constraints are left out: the SQL migrations hold them, and the introspection garbles them. The few that are value lists
 *   appear here as `enum` types instead.
 * - Partial indexes appear without their WHERE clause.
 * - The FTS5 tables (products_fts*) and schema_migrations are not mirrored (tablesFilter in drizzle.config.ts).
 *
 * These definitions describe existing tables and never generate DDL: the baseline migration (migrations/drizzle/0000_baseline.sql)
 * is a no-op. The Phase 10 promotion tables stay on Kysely (owner decision 7) and are mirrored for types only.
 */

const NOW = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const chains = sqliteTable("chains", {
  id: text().primaryKey(),
  nameHe: text("name_he").notNull(),
});

export const users = sqliteTable("users", {
  id: text().primaryKey(),
  email: text(),
  passwordHash: text("password_hash"),
  isAnonymous: integer("is_anonymous").default(1).notNull(),
  preferences: text().default("{}").notNull(),
  authProvider: text("auth_provider"),
  authSubject: text("auth_subject"),
  createdAt: text("created_at").default(NOW).notNull(),
});

export const baskets = sqliteTable("baskets", {
  id: text().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" } ),
  name: text().notNull(),
  items: text().default("[]").notNull(),
  updatedAt: text("updated_at").default(NOW).notNull(),
},
(table) => [
  index("baskets_owner_idx").on(table.ownerId, table.updatedAt),
]);

export const products = sqliteTable("products", {
  id: text().primaryKey(),
  gtin: text(),
  nameHe: text("name_he").notNull(),
  brand: text(),
  category: text().notNull(),
  sizeValue: real("size_value"),
  sizeUnit: text("size_unit", { enum: ["kg", "l", "unit"] }),
  isWeighted: integer("is_weighted").default(0).notNull(),
  matchKey: text("match_key"),
  searchText: text("search_text").notNull(),
  mergedInto: text("merged_into"),
  createdAt: text("created_at").default(NOW).notNull(),
},
(table) => [
  index("products_category_idx").on(table.category),
  index("products_match_key_idx").on(table.matchKey),
  foreignKey(() => ({
      columns: [table.mergedInto],
      foreignColumns: [table.id],
      name: "products_merged_into_products_id_fk"
    })),
]);

export const productAliases = sqliteTable("product_aliases", {
  chainId: text("chain_id").notNull(),
  chainItemCode: text("chain_item_code").notNull(),
  productId: text("product_id").notNull().references(() => products.id),
  chainName: text("chain_name").notNull(),
  firstSeen: text("first_seen").default(NOW).notNull(),
  lastSeen: text("last_seen").default(NOW).notNull(),
},
(table) => [
  index("product_aliases_product_idx").on(table.productId),
  primaryKey({ columns: [table.chainId, table.chainItemCode], name: "product_aliases_chain_id_chain_item_code_pk"})
]);

export const syncState = sqliteTable("sync_state", {
  key: text().primaryKey(),
  value: text().notNull(),
  updatedAt: text("updated_at").default(NOW).notNull(),
});

export const geocodeCache = sqliteTable("geocode_cache", {
  query: text().primaryKey(),
  lat: real(),
  lng: real(),
  found: integer().notNull(),
  updatedAt: text("updated_at").default(NOW).notNull(),
  source: text(),
});

export const storeLocationOverrides = sqliteTable("store_location_overrides", {
  storeId: text("store_id").primaryKey(),
  lat: real().notNull(),
  lng: real().notNull(),
  note: text(),
  updatedAt: text("updated_at").default(NOW).notNull(),
});

export const stores = sqliteTable("stores", {
  id: text().primaryKey(),
  chainId: text("chain_id").notNull().references(() => chains.id),
  name: text().notNull(),
  address: text().default("").notNull(),
  city: text().default("").notNull(),
  lat: real(),
  lng: real(),
  syncedAt: text("synced_at").default(NOW).notNull(),
  locPrecision: text("loc_precision", { enum: ["exact", "address", "city", "manual", "unknown"] }).default("exact").notNull(),
  addressKey: text("address_key"),
},
(table) => [
  index("stores_unlocated_idx").on(table.chainId),
  index("stores_address_key_idx").on(table.addressKey),
  index("stores_chain_idx").on(table.chainId),
  index("stores_lat_lng_idx").on(table.lat, table.lng),
]);

export const priceCache = sqliteTable("price_cache", {
  storeId: text("store_id").notNull(),
  productId: text("product_id").notNull(),
  price: real(),
  matchKind: text("match_kind", { enum: ["exact", "name", "borrowed", "missing"] }).notNull(),
  itemCode: text("item_code"),
  itemName: text("item_name"),
  fetchedAt: text("fetched_at").notNull(),
},
(table) => [
  index("price_cache_product_idx").on(table.productId),
  index("price_cache_fetched_idx").on(table.fetchedAt),
  primaryKey({ columns: [table.storeId, table.productId], name: "price_cache_store_id_product_id_pk"})
]);

export const fetchJobs = sqliteTable("fetch_jobs", {
  storeId: text("store_id").notNull(),
  basketHash: text("basket_hash").notNull(),
  productIds: text("product_ids").notNull(),
  priority: real().default(100).notNull(),
  status: text({ enum: ["queued", "running", "done", "failed"] }).default("queued").notNull(),
  nextRunAt: text("next_run_at").notNull(),
  attempts: integer().default(0).notNull(),
  lastError: text("last_error"),
  updatedAt: text("updated_at").default(NOW).notNull(),
},
(table) => [
  index("fetch_jobs_due_idx").on(table.status, table.nextRunAt, table.priority),
  primaryKey({ columns: [table.storeId, table.basketHash], name: "fetch_jobs_store_id_basket_hash_pk"})
]);

export const compareLog = sqliteTable("compare_log", {
  id: integer().primaryKey({ autoIncrement: true }),
  productIds: text("product_ids").notNull(),
  lat: real().notNull(),
  lng: real().notNull(),
  radiusKm: real("radius_km").notNull(),
  comparedAt: text("compared_at").notNull(),
},
(table) => [
  index("compare_log_time_idx").on(table.comparedAt),
]);

export const promoSourceFiles = sqliteTable("promo_source_files", {
  chainId: text("chain_id").notNull(),
  storeId: text("store_id").notNull(),
  fileStoreId: text("file_store_id").notNull(),
  fileName: text("file_name").notNull(),
  publishedAt: text("published_at").notNull(),
  fetchedAt: text("fetched_at").notNull(),
  hash: text().notNull(),
  status: text().notNull(),
  error: text(),
  stats: text().default("{}").notNull(),
},
(table) => [
  primaryKey({ columns: [table.chainId, table.storeId], name: "promo_source_files_chain_id_store_id_pk"})
]);

export const promotions = sqliteTable("promotions", {
  promoKey: text("promo_key").primaryKey(),
  chainId: text("chain_id").notNull(),
  promoId: text("promo_id").notNull(),
  description: text().default("").notNull(),
  clubId: text("club_id").default("0").notNull(),
  rewardType: text("reward_type").notNull(),
  rule: text({ enum: ["bundle", "percent", "unit_price"] }).notNull(),
  discountedPrice: real("discounted_price"),
  discountRate: real("discount_rate"),
  minQty: real("min_qty"),
  maxQty: real("max_qty"),
  minPurchase: real("min_purchase"),
  maxApplications: integer("max_applications"),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  rawConditions: text("raw_conditions").default("{}").notNull(),
},
(table) => [
  index("promotions_ends_idx").on(table.endsAt),
]);

export const promotionItems = sqliteTable("promotion_items", {
  promoKey: text("promo_key").notNull().references(() => promotions.promoKey, { onDelete: "cascade" } ),
  barcode: text().notNull(),
},
(table) => [
  index("promotion_items_barcode_idx").on(table.barcode),
  primaryKey({ columns: [table.promoKey, table.barcode], name: "promotion_items_promo_key_barcode_pk"})
]);

export const promotionStores = sqliteTable("promotion_stores", {
  promoKey: text("promo_key").notNull().references(() => promotions.promoKey, { onDelete: "cascade" } ),
  storeId: text("store_id").notNull(),
},
(table) => [
  index("promotion_stores_store_idx").on(table.storeId),
  primaryKey({ columns: [table.promoKey, table.storeId], name: "promotion_stores_promo_key_store_id_pk"})
]);

