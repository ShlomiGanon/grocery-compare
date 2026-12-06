import { sqliteTable, text, real } from 'drizzle-orm/sqlite-core';

/**
 * Mirror of the tables created by the hand-written migrations 001-008, for typed joins from new code.
 *
 * Partial for now: only `stores`, which the price-file tables reference. The full mirror is produced after v1.1.0 by building a
 * scratch database from the migrations and running drizzle-kit's introspection against it, then reviewed into this file. These
 * definitions describe existing tables; they never generate DDL (the baseline migration is a no-op).
 */
export const stores = sqliteTable('stores', {
  id: text('id').primaryKey(),
  chainId: text('chain_id').notNull(),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  city: text('city').notNull().default(''),
  lat: real('lat'),
  lng: real('lng'),
  syncedAt: text('synced_at').notNull(),
  locPrecision: text('loc_precision', { enum: ['exact', 'address', 'city', 'manual', 'unknown'] }).notNull().default('exact'),
  addressKey: text('address_key'),
});
