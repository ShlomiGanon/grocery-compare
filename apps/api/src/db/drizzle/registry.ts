import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core';

/**
 * Tables of Phase 11 Layer 2 (docs/PHASE11_LAYER2_DESIGN.md, section 1): the registry's learning state per chain, and the map from
 * a chain's file store numbers to DB stores, which moves here from data/transparency-stores.json (kept as the seed and as the
 * manual-override file).
 */

/** Per chain: chain_items rows up to this last_seen have been learned into the registry. */
export const registryLearnState = sqliteTable('registry_learn_state', {
  chainId: text('chain_id').primaryKey(),
  learnedThrough: text('learned_through').notNull(),
  /** products this chain introduced */
  products: integer('products').notNull().default(0),
  aliases: integer('aliases').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

/** A chain's file store number → the DB store(s) it feeds (one branch can be listed twice by PriceIL). */
export const fileStoreMap = sqliteTable(
  'file_store_map',
  {
    chainId: text('chain_id').notNull(),
    fileStoreId: text('file_store_id').notNull(),
    storeId: text('store_id').notNull(),
    /** auto = matched by name / address (pnpm transparency:stores); manual = hand-checked, wins over auto */
    source: text('source', { enum: ['auto', 'manual'] }).notNull(),
    matchedAt: text('matched_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.chainId, t.fileStoreId, t.storeId] }), index('file_store_map_store_idx').on(t.storeId)],
);
