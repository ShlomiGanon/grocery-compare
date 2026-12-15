import { sqliteTable, text, integer, real, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { stores } from './legacy';

/**
 * Tables for the chains' price files as the regular-price source (Phase 11, Layer 1; docs/PHASE11_LAYER1_DESIGN.md, section 2).
 * Times are ISO-8601 UTC text and prices REAL shekels, as in the existing tables; weighted items are priced per 100 g, the
 * convention price_cache already uses.
 */

export const FILE_KINDS = ['PriceFull', 'Price', 'PromoFull', 'Promo', 'Stores'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const PRICE_SOURCES = ['files', 'priceil'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];

/** One ingestion pass for one chain: the daily full pass or an hourly delta pass. Kept 30 days. */
export const ingestRuns = sqliteTable(
  'ingest_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    chainId: text('chain_id').notNull(),
    mode: text('mode', { enum: ['full', 'delta'] }).notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
    ok: integer('ok', { mode: 'boolean' }),
    /** targets, applied, unchanged, rejected, failed */
    stats: text('stats', { mode: 'json' }).$type<Record<string, number>>(),
  },
  (t) => [index('ingest_runs_chain_idx').on(t.chainId, t.startedAt)],
);

/** One fetched file: the ingestion audit log and the input to the fitness check. Kept 14 days. */
export const sourceFiles = sqliteTable(
  'source_files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: integer('run_id')
      .notNull()
      .references(() => ingestRuns.id),
    chainId: text('chain_id').notNull(),
    /** the chain's own branch number; null for chain-wide files */
    fileStoreId: text('file_store_id'),
    kind: text('kind', { enum: FILE_KINDS }).notNull(),
    fileName: text('file_name').notNull(),
    publishedAt: text('published_at').notNull(),
    fetchedAt: text('fetched_at').notNull(),
    /** sha-256 of the compressed bytes, as in Phase 10 */
    hash: text('hash').notNull(),
    bytes: integer('bytes').notNull(),
    status: text('status', { enum: ['applied', 'unchanged', 'rejected', 'failed'] }).notNull(),
    /** why rejected or failed: a fitness-check id or the error message */
    reason: text('reason'),
    /** items, valid, internal, invalid, changed, ms */
    stats: text('stats', { mode: 'json' }).$type<Record<string, number>>(),
  },
  (t) => [
    uniqueIndex('source_files_name_uq').on(t.chainId, t.fileName),
    index('source_files_store_idx').on(t.chainId, t.fileStoreId, t.kind, t.publishedAt),
  ],
);

/** Current price of a barcode at a DB store, from that store's newest applied file. No history. */
export const storePrices = sqliteTable(
  'store_prices',
  {
    storeId: text('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** the file's ItemCode */
    barcode: text('barcode').notNull(),
    /** regular price; per 100 g when weighted */
    price: real('price').notNull(),
    /** the item's PriceUpdateTime: when the shelf price last changed */
    priceUpdatedAt: text('price_updated_at'),
    /** best simple public unit price (a read shortcut; the promotion tables are authoritative) */
    promoPrice: real('promo_price'),
    promoEndsAt: text('promo_ends_at'),
    /** best simple club unit price */
    clubPrice: real('club_price'),
    clubId: text('club_id'),
    clubEndsAt: text('club_ends_at'),
    /** the file the row came from; no foreign key because source_files is pruned */
    sourceFileId: integer('source_file_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.barcode] }), index('store_prices_barcode_idx').on(t.barcode)],
);

/** What a chain's files say about an item, once per chain. Input for Layer 2's product registry. */
export const chainItems = sqliteTable(
  'chain_items',
  {
    chainId: text('chain_id').notNull(),
    barcode: text('barcode').notNull(),
    /** ItemName as published */
    name: text('name').notNull(),
    manufacturer: text('manufacturer'),
    /** as published, e.g. "100 גרם", "ליטר" */
    unitOfMeasure: text('unit_of_measure'),
    /** pack size in that unit */
    quantity: real('quantity'),
    isWeighted: integer('is_weighted', { mode: 'boolean' }).notNull(),
    /** ItemType 0: the chain's internal code rather than a manufacturer barcode */
    internalCode: integer('internal_code', { mode: 'boolean' }).notNull().default(false),
    firstSeen: text('first_seen').notNull(),
    lastSeen: text('last_seen').notNull(),
  },
  (t) => [primaryKey({ columns: [t.chainId, t.barcode] }), index('chain_items_barcode_idx').on(t.barcode)],
);

/** Per DB store: which file its current rows came from, for the hash skip and delta ordering. */
export const storePriceState = sqliteTable('store_price_state', {
  storeId: text('store_id')
    .primaryKey()
    .references(() => stores.id, { onDelete: 'cascade' }),
  chainId: text('chain_id').notNull(),
  fileStoreId: text('file_store_id').notNull(),
  /** last applied PriceFull */
  fullFileId: integer('full_file_id').notNull(),
  fullHash: text('full_hash').notNull(),
  fullPublishedAt: text('full_published_at').notNull(),
  /** newest applied Price (delta) file, if any */
  deltaPublishedAt: text('delta_published_at'),
  /** set when a delta failed; later deltas wait for the next full file */
  deltaGapSince: text('delta_gap_since'),
  servedFrom: text('served_from', { enum: PRICE_SOURCES }).notNull(),
  /** why priceil, when it is */
  reason: text('reason'),
});

/** Every fitness-check result: one row per (run, check, store). Kept 30 days. */
export const fitnessResults = sqliteTable(
  'fitness_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** null for the agreement check (C6), which runs outside ingestion */
    runId: integer('run_id').references(() => ingestRuns.id),
    chainId: text('chain_id').notNull(),
    /** null for chain-level checks */
    storeId: text('store_id'),
    check: text('check').notNull(),
    value: real('value'),
    threshold: text('threshold'),
    passed: integer('passed', { mode: 'boolean' }).notNull(),
    checkedAt: text('checked_at').notNull(),
  },
  (t) => [index('fitness_results_chain_idx').on(t.chainId, t.checkedAt)],
);

/** Per chain: the source the compare path uses now, and why. Read on every compare (cached in memory). */
export const chainSource = sqliteTable('chain_source', {
  chainId: text('chain_id').primaryKey(),
  servedFrom: text('served_from', { enum: PRICE_SOURCES }).notNull(),
  since: text('since').notNull(),
  /** failing check ids, 'agreement-pending', or 'owner' for a manual pin */
  reason: text('reason'),
  passStreak: integer('pass_streak').notNull().default(0),
  /** C6 passed at least once; a chain cannot switch to files before */
  agreementPassedAt: text('agreement_passed_at'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
});
