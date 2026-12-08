# Phase 11, Layer 1: price update mechanism (design note)

Current state of all work: [STATUS.md](STATUS.md).

Status: **approved 2026-12-06**, with the owner's decisions in section 12. Written 2026-12-06 on `design/11-layer1`.
Implementation (on `feature/11-layer1`, not merged before v1.1.0): sections 2–8, the `off` / `shadow` stages of 11 and the
agreement-check command are built and tested (2026-12-08; section 7's choices in DECISIONS.md D-42, the command's in D-43). Still
open: the measurements of section 9 (they need a shadow run on real data), and the `on` stage (after C6, the owner's call).

Layer 1 makes the chains' own price-transparency files the regular-price source for the four chains that have an adapter: Shufersal,
Rami Levy, Carrefour and Victory. PriceIL stays the source for every other chain, and the fallback for an adapter chain whose fitness
check fails. Layers 2 (mapping and indexing) and 3 (fast engine) get their own notes. This one only covers how prices get in, how we
decide whether to trust them, and how the compare path chooses a source.

**Builds on v1.1.0.** The Phase 10 code this note refers to (`apps/api/src/transparency/*`, migration 008) is on
`feature/10-transparency-promos` and reaches `main` when v1.1.0 is merged. The numbers come from `docs/TRANSPARENCY_PRICES_EVAL.md`
(spike/11, verdict partial go). That document is re-cut into the Phase 11 branch first.

## 1. What the project uses for database access today

- **One connection, two layers.** `openDatabase()` (`apps/api/src/db/database.ts`) opens a `better-sqlite3` database (WAL,
  `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`) and wraps it in **Kysely** (`SqliteDialect`). It returns
  `{ db, raw, close }`. Application code is meant to go through `db`; `raw` is used by the migration runner, the demo guard, backups and
  two maintenance statements.
- **Types are hand-written.** `apps/api/src/db/schema.ts` declares the 16 table interfaces and `interface DB`. Nothing checks that they
  match the SQL.
- **Migrations are hand-written SQL.** `apps/api/migrations/001_init.sql` … `008_promotions.sql`, applied by `migrate()`
  (`apps/api/src/db/migrate.ts`). It runs in sorted order, one transaction per file, forward-only, and tracks applied migrations in
  `schema_migrations(name, applied_at)`. It is called from `bootstrapData` at startup, from `scripts/setup-db.ts` and from the test
  context. `src/repos/accounts.test.ts` pins the exact list of 8 names.
- **Raw SQL in application code.** About 25 Kysely ``sql`…` `` fragments, mostly in `catalog/kysely-registry.ts` (FTS5 `MATCH`, a
  recursive CTE), `prices/price-cache.ts` and `transparency/repo.ts`. The recurring pattern is a `json_each(…)` IN-list. There are
  also two `raw.prepare` calls outside `db/`.
- **Safety around the real database.** The demo guard (`db/demo-guard.ts`) refuses demo mode on a database holding real data. The
  backup scheduler (`db/backup.ts`) keeps 7 daily copies. **No backup is taken before migrations run.** Layer 1 adds one (section 8).
- **Dependencies:** `better-sqlite3` 12.11, `kysely` 0.28. Drizzle is not installed yet.

**Migration path (decided: Drizzle for new tables).**
- Drizzle runs on the **same** `better-sqlite3` handle: `drizzle(raw, { schema })`. `DbHandle` gains `orm`, and Kysely and Drizzle
  share one connection and one transaction scope per call site.
- All Layer 1 tables are defined and queried with Drizzle, with no hand-written SQL in new code.
- Existing repositories stay on Kysely until a change touches them. Then they move to Drizzle in the same branch, one repository at a
  time, with no big-bang rewrite.
- The Drizzle schema mirrors 001–008 (section 8), so new code can join old tables with checked types. Once the mirror is complete,
  `db/schema.ts` can be derived from it (`InferSelectModel`) instead of being kept by hand.
- Exceptions that stay as SQL: the FTS5 table `products_fts` and its triggers (Drizzle has no FTS5 model). These remain in migration
  002 and are excluded from the Drizzle schema.

## 2. Data model (Drizzle, new tables)

Design rules:
- One row per (DB store, barcode) for the current price. **No history.** A full file replaces the store's rows, which keeps disk flat
  day to day (spike section 7).
- Product facts that do not depend on the branch (name, manufacturer, unit, pack size) live once per chain, not once per store. That
  keeps the per-store table close to the spike's 53–58 bytes per row, and it is what Layer 2's product registry learns from.
- Promotions and club prices stay in the Phase 10 tables (`promotions`, `promotion_items`, `promotion_stores`). The engine needs
  their full rules (multi-buy, minimum purchase, club id), so they cannot be flattened into a price column. Layer 1 adds the
  *simple* single-unit promotion and club price to the price row as a read shortcut for Layer 2's index. The promotion tables stay the
  authority.
- Times are ISO-8601 UTC text, as in the existing tables. Prices are `REAL` shekels, as in `price_cache`. For weighted items the
  price is per 100 g, the convention `price_cache` already uses. Checked on the four sample files: a weighted item's `ItemPrice` is
  per kilogram in every chain, whatever `UnitOfMeasure` says. Victory labels one weighted item "גרם 100" with `ItemPrice` 52 and
  `UnitOfMeasurePrice` 5200, which only reads as ₪52/kg. So the parser divides by 10.

```ts
// apps/api/src/db/drizzle/prices.ts
import { sqliteTable, text, integer, real, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { stores } from './legacy';

/** One fetched file: the audit log for ingestion and the input to the fitness check. Kept 14 days. */
export const sourceFiles = sqliteTable('source_files', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: integer('run_id').notNull().references(() => ingestRuns.id),
  chainId: text('chain_id').notNull(),
  fileStoreId: text('file_store_id'),                 // the chain's own branch number; null for chain-wide files
  kind: text('kind', { enum: ['PriceFull', 'Price', 'PromoFull', 'Promo', 'Stores'] }).notNull(),
  fileName: text('file_name').notNull(),
  publishedAt: text('published_at').notNull(),
  fetchedAt: text('fetched_at').notNull(),
  hash: text('hash').notNull(),                       // sha-256 of the compressed bytes, as in Phase 10
  bytes: integer('bytes').notNull(),
  status: text('status', { enum: ['applied', 'unchanged', 'rejected', 'failed'] }).notNull(),
  reason: text('reason'),                             // why rejected/failed: a fitness-check id or the error
  stats: text('stats', { mode: 'json' }),             // items, parsed, skipped, changed, ms
}, (t) => [
  uniqueIndex('source_files_name_uq').on(t.chainId, t.fileName),
  index('source_files_store_idx').on(t.chainId, t.fileStoreId, t.kind, t.publishedAt),
]);

/** One ingestion pass for one chain (daily full or an hourly delta pass). */
export const ingestRuns = sqliteTable('ingest_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chainId: text('chain_id').notNull(),
  mode: text('mode', { enum: ['full', 'delta'] }).notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  ok: integer('ok', { mode: 'boolean' }),
  stats: text('stats', { mode: 'json' }),             // targets, applied, unchanged, rejected, failed
}, (t) => [index('ingest_runs_chain_idx').on(t.chainId, t.startedAt)]);

/** Current price of a barcode at a DB store, from that store's newest applied file. */
export const storePrices = sqliteTable('store_prices', {
  storeId: text('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  barcode: text('barcode').notNull(),                 // the file's ItemCode
  price: real('price').notNull(),                     // regular price; per 100 g when weighted
  priceUpdatedAt: text('price_updated_at'),           // the item's PriceUpdateTime: when the shelf price last changed
  promoPrice: real('promo_price'),                    // best simple public unit price, if any (shortcut; promotions table is authoritative)
  promoEndsAt: text('promo_ends_at'),
  clubPrice: real('club_price'),                      // best simple club unit price, if any
  clubId: text('club_id'),
  clubEndsAt: text('club_ends_at'),
  sourceFileId: integer('source_file_id').notNull(),  // the file the row came from (no FK: source_files is pruned)
}, (t) => [
  primaryKey({ columns: [t.storeId, t.barcode] }),
  index('store_prices_barcode_idx').on(t.barcode),
]);

/** What the chain's files say about an item, once per chain. Input for Layer 2's product registry. */
export const chainItems = sqliteTable('chain_items', {
  chainId: text('chain_id').notNull(),
  barcode: text('barcode').notNull(),
  name: text('name').notNull(),                       // ItemName as published
  manufacturer: text('manufacturer'),
  unitOfMeasure: text('unit_of_measure'),             // as published (e.g. "100 גרם", "ליטר")
  quantity: real('quantity'),                         // pack size in that unit
  isWeighted: integer('is_weighted', { mode: 'boolean' }).notNull(),
  firstSeen: text('first_seen').notNull(),
  lastSeen: text('last_seen').notNull(),
}, (t) => [
  primaryKey({ columns: [t.chainId, t.barcode] }),
  index('chain_items_barcode_idx').on(t.barcode),
]);

/** Per store: which file the current rows came from, for hash skip and delta ordering. */
export const storePriceState = sqliteTable('store_price_state', {
  storeId: text('store_id').primaryKey().references(() => stores.id, { onDelete: 'cascade' }),
  chainId: text('chain_id').notNull(),
  fileStoreId: text('file_store_id').notNull(),
  fullFileId: integer('full_file_id').notNull(),      // last applied PriceFull
  fullHash: text('full_hash').notNull(),
  fullPublishedAt: text('full_published_at').notNull(),
  deltaPublishedAt: text('delta_published_at'),       // newest applied Price (delta) file, if any
  servedFrom: text('served_from', { enum: ['files', 'priceil'] }).notNull(),
  reason: text('reason'),                             // why priceil, when it is
});

/** Every fitness check result: one row per (run, check). Kept 30 days. */
export const fitnessResults = sqliteTable('fitness_results', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: integer('run_id').notNull().references(() => ingestRuns.id),
  chainId: text('chain_id').notNull(),
  storeId: text('store_id'),                          // null for chain-level checks
  check: text('check').notNull(),                     // id from section 6
  value: real('value'),
  threshold: real('threshold'),
  passed: integer('passed', { mode: 'boolean' }).notNull(),
  checkedAt: text('checked_at').notNull(),
}, (t) => [index('fitness_results_chain_idx').on(t.chainId, t.checkedAt)]);

/** Per chain: the source the compare path uses now, and why. Read on every compare (cached in memory). */
export const chainSource = sqliteTable('chain_source', {
  chainId: text('chain_id').primaryKey(),
  servedFrom: text('served_from', { enum: ['files', 'priceil'] }).notNull(),
  since: text('since').notNull(),
  reason: text('reason'),                             // failing check ids, or 'owner' for a manual pin
  passStreak: integer('pass_streak').notNull().default(0),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
});
```

**Mapping file stores to DB stores** stays in `data/transparency-stores.json`, as in Phase 10 (file branch → one or more DB store ids).
One file can feed more than one DB store when PriceIL lists the same branch twice. The rows are then written for each mapped id.
Moving the map into a table is a Layer 2 item, together with the registry.

## 3. ChainAdapter interface

Phase 10 already has `ChainAdapter { key, chainId, listFiles(kind, fileStoreIds?), download(file) }` and `BaseAdapter` (timeouts, a
20 MB cap, in-memory download), with four implementations. All four can already list and download `PriceFull`. Parsing is shared: every
chain publishes the same XML schema, and the streaming helpers in `transparency/xml.ts` already handle gzip, zip and encoding.
Layer 1 widens the interface rather than replacing it:

```ts
type FileKind = 'PriceFull' | 'Price' | 'PromoFull' | 'Promo' | 'Stores';

interface ChainAdapter {
  key: ChainKey;
  chainId: string;
  /** What this chain publishes and how often; drives the scheduler. */
  capabilities: {
    kinds: readonly FileKind[];
    priceDeltas: 'none' | 'hourly';     // Rami Levy and Victory: 'hourly'; Shufersal, Carrefour: 'none' (section 4)
  };
  listFiles(kind: FileKind, fileStoreIds?: string[]): Promise<RemoteFile[]>;   // unchanged
  download(file: RemoteFile): Promise<Uint8Array>;                              // unchanged
  /** Chain-specific fixes applied to each parsed item before validation (units, weighted flags, code padding). Default: identity. */
  normalizeItem?(item: PriceRecord): PriceRecord;
}

/** Shared by all chains; one generator, items streamed, the file never written to disk. */
function parsePrices(bytes: Uint8Array, file: RemoteFile, adapter: ChainAdapter): Iterable<PriceRecord | ParseIssue>;

interface PriceRecord {
  barcode: string; price: number; isWeighted: boolean;
  name: string; manufacturer: string | null; unitOfMeasure: string | null; quantity: number | null;
  priceUpdatedAt: string | null;
}
```

How the four adapters fit:

| Chain | listFiles today | PriceFull | Price deltas | Change needed |
|---|---|---|---|---|
| Shufersal | one page per store (`catID=2` PriceFull, `1` Price) | daily ~03:00 | the per-store page lists only the newest | add `Price` to the kind map, `priceDeltas: 'none'` |
| Rami Levy (Cerberus) | one search per store after public login | 3 a day | hourly | `Price` kind in the search pattern; `'hourly'` |
| Carrefour | the day's JSON list, filtered by store | daily ~05:10 | none listed for the sample branch | `'none'` |
| Victory (laibcatalog) | one chain-wide JSON list | daily ~05:15 | hourly | `Price` kind; `'hourly'` |

The impact script's ad-hoc `regularPrices()` (`scripts/transparency-impact.ts`) becomes a call to `parsePrices`, so the measurements
and production read prices the same way.

## 4. Incremental ingestion

**Daily full pass** (per chain; chains in parallel, one request at a time within a chain, as in Phase 10). It runs after the chain's
morning file (default 07:00 Israel time, `PRICE_FILES_RUN_AT`), on the same bounded-area target set as Phase 10 promotions
(`TransparencyIngest.targets()`):

1. List `PriceFull` for the target branches and keep the newest per branch.
2. If its hash equals `store_price_state.full_hash` for every mapped DB store, record `unchanged` and stop. No download beyond the
   list where the portal gives the hash; otherwise download, hash and compare.
3. Otherwise parse, run the per-file checks (section 6), and **apply** in one transaction (section 5) or **reject** (keep the old rows,
   record the reason).
4. After all branches: the chain-level checks, then `chain_source` is updated.

**Hourly delta pass**, only for `priceDeltas: 'hourly'` chains (Rami Levy, Victory), behind `PRICE_FILES_DELTAS` (default off in the
first rollout stage). It runs at minute 20 every hour from 07:20 to 23:20:

1. List `Price` files for the target branches published after the store's watermark,
   `max(full_published_at, delta_published_at)`.
2. Apply them **in published order**, each in its own transaction, as upserts: a `Price` file lists only changed items. A delta never
   deletes rows. Removals arrive with the next full file.
3. **Gap rule:** if a delta fails to download or parse, the store's later deltas wait. Applying them out of order could leave an older
   price on top. The next `PriceFull` (Rami Levy publishes three a day) resets the store and clears the gap.
4. If a newer `PriceFull` is listed, it is applied instead of the deltas before it.

**Volume** (spike section 2): Victory published 7 hourly files for the sample branch by noon, and Rami Levy 6. Their size was not
measured. That is the first measurement of Layer 1 (section 9).

The Phase 10 promotion ingestion keeps running unchanged at 06:30. After a promotion file is replaced, the store's `promo_*` and
`club_*` shortcut columns are recomputed from the promotion tables in the same transaction as the promotion write.

## 5. Per-store overwrite in one transaction, with orphan cleanup

Applying a full file for one branch is one better-sqlite3 transaction, through Drizzle (`orm.transaction(tx => …)`, synchronous):

1. `DELETE FROM store_prices WHERE store_id IN (<mapped DB stores>)`.
2. Insert the parsed rows for each mapped store, in chunks of 500 rows per statement (SQLite's variable limit).
3. Upsert `chain_items` (name, manufacturer, unit, quantity, `last_seen`).
4. Recompute the promotion shortcut columns for these stores from `promotion_items` / `promotion_stores`.
5. Insert the `source_files` row (`applied`) and upsert `store_price_state`.

If any step throws, the whole transaction rolls back, and the store keeps its previous rows and state. Compare reads never see a
half-written store: SQLite in WAL mode gives readers the last committed snapshot. Expected cost: 4,000–14,000 rows per branch, which
better-sqlite3 inserts in well under a second (to be measured; section 9).

**Orphan cleanup** runs at the end of each daily pass, in its own transaction:
- `store_prices` and `store_price_state` rows for stores that are no longer mapped, or no longer in a compared area for 7 days.
  Cascade covers stores deleted from `stores`.
- `chain_items` not seen in any file for 30 days.
- `source_files` older than 14 days, `fitness_results` older than 30 days, `ingest_runs` older than 30 days.
- The bootstrap cleanup that already drops `price_cache` rows of unknown stores (`bootstrap.ts`) gets the same treatment for
  `store_prices`.

## 6. Fitness check

Checks run after every pass. A **file** check failing rejects that file: the store keeps its last good rows while they are within the
age limit. A **store** check failing serves that store from PriceIL. A **chain** check failing serves the whole chain from PriceIL. The
thresholds are config values, and the defaults below are proposals from the spike's numbers for the owner to confirm.

| # | Check | Level | Measured as | Threshold (default) | Action on failure |
|---|---|---|---|---|---|
| F1 | Parse rate | file | valid items / items (barcode 4–14 digits, price > 0 and < ₪5,000) | ≥ 99 % | reject file |
| F2 | Size sanity | file | items vs. the store's previous applied full file | ≥ 60 % of previous | reject file |
| F3 | Price jump | file | share of barcodes whose price changed by more than ×2 or ÷2 vs. previous | ≤ 2 % | reject file |
| S1 | File age | store | now − newest applied file's `published_at` | ≤ 36 h (as Phase 10) | store → PriceIL |
| C1 | Fetch success | chain | targets with a fresh applied or unchanged file / targets | ≥ 90 % | chain → PriceIL |
| C2 | Store mapping | chain | the chain's DB stores in compared areas that are mapped / all of them | ≥ 90 % (spike: 58/60) | chain → PriceIL |
| C3 | Basket overlap | chain | eval-basket barcodes present at the chain's median target store (`data/eval-baskets.json`) | ≥ 75 % (spike: 82–98 %) | chain → PriceIL |
| C4 | Cross-chain sanity | chain | median of (chain price / median of the other adapter chains' prices) over shared barcodes in the area | 0.7–1.4 | chain → PriceIL |
| C5 | Promotion coverage | chain | targets with a current PromoFull (Phase 10) | ≥ 90 % | warning only (`/v1/status`) |
| C6 | Agreement with PriceIL | chain | on a fixed sample of 50 (store, barcode) pairs that PriceIL prices as exact: median abs. difference, share within 5 % | median ≤ 2 % and ≥ 80 % within 5 % | chain stays on PriceIL; **gate for the first switch only** |

**C6 needs PriceIL calls.** About 50 products a chain, so 5 requests, are inside the quota. It is never scheduled: it runs only when
the owner says so (decision 3, section 12). Until C6 has passed for a chain, the chain cannot leave PriceIL, whatever the other checks
say.

**F1 on the spike files** (the shared parser, 2026-12-06):

| Chain | Valid |
|---|---|
| Shufersal | 100 % |
| Rami Levy | 100 % |
| Carrefour | 99.86 % (10 internal codes under 4 digits) |
| Victory | 99.94 % (2 short codes, and a ₪5,750 phone over the ₪5,000 cap) |

Internal codes (`ItemType` 0) of 4 digits or more are valid records, marked as internal: 11, 187, 0 and 508 items.

**Hysteresis.** A chain falls back to PriceIL on the first failing chain check, and goes back to files after **2** consecutive daily
passes with every check green. The owner can pin a chain to either source (`chain_source.pinned`). Every transition is logged, and
the failing check ids go to `chain_source.reason`.

## 7. Per-chain PriceIL fallback in the compare path

The compare service already has two price paths: `collectViaCache` for PriceIL, and `collectPerChain` for demo. Layer 1 adds a source
decision **per store** in `collectViaCache`, before the cache read:

- **Files store:** the store's chain has `chain_source.served_from = 'files'`, and the store has `store_price_state.served_from =
  'files'` within the age limit. Basket lines are priced from `store_prices`, by joining the basket's products on `products.gtin =
  store_prices.barcode`. No `price_cache` read and no PriceIL fetch for that store.
- **Anything else:** the existing path, unchanged: `price_cache`, the fetcher, the queue, timeouts and partial results.

Details:
- **A product that has no barcode in the registry** (PriceIL group references) is priced through PriceIL even at a files store, until
  Layer 2's registry maps it.
- **A barcode the files store does not list** is treated as **not sold there**: missing, not borrowed. That is the point of the spike's
  finding that 7 of 10 PriceIL rows priced an item the branch does not sell. It is decision 1 in section 12.
- **Promotions and clubs** are unchanged. `applyClubPricing` and `priceBasket` get the same inputs, and a store's promotions still
  come from the Phase 10 tables. The regular price now comes from the same publisher and the same morning as the promotion.
- **`price_cache` is never written from files.** It stays PriceIL's, so falling back is instant and the demo guard's meaning is
  unchanged. The guard additionally treats rows in `store_prices` as real data.
- **Visibility:**
  - Each store in the response carries `priceSource: 'files' | 'priceil'`. This is a minor schema bump, following the usual rule.
  - `/v1/status` lists per chain the source, since when, failing checks, the last full and delta file, and stores served from files.
  - `/v1/health` gets a `prices` block parallel to `promotions`. A chain on fallback makes health `degraded` only if it was meant to be
    on files.

## 8. Migration runner

Proposal: **one runner, one tracking table.** drizzle-kit only generates migrations; it never applies them.

1. Drizzle config (`apps/api/drizzle.config.ts`): `dialect: 'sqlite'`, `schema: './src/db/drizzle/*.ts'`, `out: './migrations/drizzle'`.
   A `tablesFilter` excludes `products_fts*` and `schema_migrations`.
2. **Mirror 001–008:** build a scratch database from the existing migrations in a temporary folder (never the real database), run
   `drizzle-kit pull` against it, and review the output into `src/db/drizzle/legacy.ts`. Then generate a **baseline** migration whose
   SQL is replaced by a no-op comment. Drizzle's snapshot then knows the legacy tables, and later `generate` runs produce only new
   tables.
3. `migrate()` keeps applying `migrations/*.sql` (001–008) as today. Then it applies `migrations/drizzle/*.sql` in the order of
   drizzle-kit's `meta/_journal.json`, splitting on drizzle-kit's statement breakpoints, one transaction per file. Each file is recorded
   in the **same** `schema_migrations` table as `drizzle/<tag>`.
4. **Backup before migrating:** if the database is a file and at least one migration is pending, `backupDatabase()` runs first. This
   closes the gap noted in section 1.
5. **Tests:**
   - the migration-list test is extended with the Drizzle entries, in order;
   - a new drift test builds a database through the runner and asserts `drizzle-kit check` and a generate dry run report no changes;
   - an upgrade test runs the runner over a v1.1.0-shaped database (built from 001–008 with sample rows) and checks that nothing is
     lost.

The alternative, Drizzle's own `migrate()` alongside the existing runner, means two tracking tables and two orders to reason about.
It is not recommended.

**How to add a table or a column** (to go into `docs/TECHNICAL.md`): change `src/db/drizzle/*.ts` → `pnpm db:generate` → review the
generated SQL → run the tests (the list and drift tests fail until the new migration is listed) → commit the schema, the SQL and the
journal together.

## 9. Memory, disk and download budget

From the spike (40 branches, mean ~7,700 products each). The new rows are mine to measure at the start of implementation.

| Item | Estimate | Basis |
|---|---|---|
| `store_prices` | ~17 MB for 40 branches (310,000 rows); +30–50 % for the barcode index and the promotion shortcut columns | spike: 53–58 B/row with the PK; index and columns not measured |
| `chain_items` | ~3–6 MB (4 chains × ~15,000–25,000 items × ~150–250 B with Hebrew names) | estimate |
| `source_files`, `fitness_results`, `ingest_runs` | < 1 MB (14 / 30 days) | ~60 files a day plus hourly deltas |
| Disk growth day to day | ~0: each full file replaces the store's rows | no history kept |
| Download | ~21 MB/day of gzip for full files + the hourly deltas of 2 chains (not measured) | spike: 40 × ~530 kB |
| Time | 0.5–14 s download + < 1 s parse per file; 4 chains in parallel, ~10–20 branches each → a few minutes a day | spike section 1 |
| Memory | one compressed file in memory per chain (≤ 1.1 MB measured, 20 MB cap); items streamed | Phase 10 adapters |

First measurements in implementation:
- size and count of hourly `Price` files for Rami Levy and Victory;
- the real bytes per row with the index;
- transaction time per branch.

They go into this table before Layer 2's note.

## 10. Test plan

No network in any test. Fixtures are anonymised snippets of real files and recorded portal listings, as in Phase 10.

- **Parser:** `PriceFull` and `Price` fixtures per chain covering:
  - weighted items and the per-100 g conversion;
  - missing optional fields;
  - invalid rows counted as issues;
  - the encodings and containers each chain uses.
- **Adapters:** `listFiles` for the `Price` kind against recorded listings; capabilities per chain.
- **Ingestion repository:**
  - full apply replaces exactly the store's rows;
  - a failure mid-transaction leaves the previous rows and state (inject a throw after the delete);
  - the hash skip records `unchanged` with no writes;
  - deltas apply in published order and stop at a gap;
  - a newer full file supersedes pending deltas;
  - orphan cleanup;
  - shortcut columns follow promotion changes.
- **Fitness:** each check at its boundary (just under / at / just over the threshold) and its action; hysteresis (fallback on 1 fail,
  return after 2 passes); a pinned chain ignores the checks; C6 gating.
- **Compare:**
  - a files store is priced from `store_prices` with no PriceIL call (the PriceIL client stubbed to fail on use);
  - a fallback chain uses the existing path;
  - a barcode-less product at a files store goes to PriceIL;
  - an unlisted barcode is missing;
  - `priceSource` in the response.
  - **Golden test:** with `store_prices` filled from the same numbers as `price_cache`, results are identical to today's.
- **Migrations:** the list test, the drift test, the upgrade test, and the backup before a pending migration (temp file database).
- **Demo guard:** `store_prices` rows count as real data.
- **End-to-end:** unchanged journeys on the demo API (`:memory:`). The store page shows nothing new to the user except an optional
  source line on the store detail, if the owner wants one (decision 6).

## 11. Rollout behind a flag

| Flag | Values | Default |
|---|---|---|
| `PRICE_FILES_MODE` | `off` (no ingestion) · `shadow` (ingest and check, compare still PriceIL; `/v1/status` shows what the source would be and the price differences) · `on` (the per-chain source decision applies) | `off` |
| `PRICE_FILES_CHAINS` | subset of `shufersal,rami_levy,carrefour,victory` | all four |
| `PRICE_FILES_DELTAS` | hourly deltas for Rami Levy and Victory | `false` |
| `PRICE_FILES_RUN_AT` | daily full pass, Israel time | `07:00` |

Stages:
1. **Merge with `off`.** Behaviour is identical to v1.1.0, and the migrations add empty tables.
2. **Shadow on the real API** for 7 unattended days, the acceptance length the plan sets for Phase 11. The fitness results and the
   shadow price differences are reviewed by the owner.
3. **C6** per chain on the owner's approval (within the PriceIL quota).
4. **`on`,** one chain at a time, in the order the owner chooses. Then turn deltas on.

**Rollback** is `PRICE_FILES_MODE=off`, or pinning a chain to PriceIL. `price_cache` is untouched by Layer ## 12. Owner decisions (2026-12-06)

| # | Question | Decision |
|---|---|---|
| 1 | Barcode the store's file does not list | **Not sold there**: the line is missing at that store, never borrowed from PriceIL. |
| 2 | Fitness thresholds (section 6) | **Defaults accepted**, listed in the README. Reviewed again after the shadow run. |
| 3 | Agreement check (C6) | **Never scheduled.** It runs only when the owner says "run the agreement check": 50 (store, barcode) pairs per chain, about 5 PriceIL requests per chain. A chain cannot switch to files until it has passed. Command below. |
| 4 | Hourly price-change files (Rami Levy, Victory) | **In Layer 1**, behind `PRICE_FILES_DELTAS`, off by default. |
| 5 | Migration runner | **One runner and one tracking table**; drizzle-kit only generates; a backup before applying anything pending; the schema-drift test stays. |
| 6 | Price source shown to users | **One small line on the store-detail page only**, not on the results list: "מחירים מקובץ הרשת, עודכן 06:30" (the file's publish time) or "מחירים מספק חיצוני". Text, not colour, carries the meaning (design brief). |
| 7 | Phase 10 promotion tables | **Stay on Kysely** until a change touches them; mirrored in the Drizzle schema for types. |

**The agreement-check command.** From `apps/api`, against the real database's API process (run by the owner or on the owner's word only):

```
pnpm prices:agreement -- --chain <shufersal|rami_levy|carrefour|victory> [--pairs 50] [--dry-run]
```

It picks the 50 pairs from `price_cache` rows PriceIL priced as exact at the chain's target stores (the newest first). It fetches those
pairs once through the existing PriceIL queue, inside the rate limit; `--dry-run` lists the pairs and the request count without
calling PriceIL. It compares them with `store_prices` and records one `fitness_results` row per chain (check `C6`). The result is
printed as a table and shown in `/v1/status`. Nothing schedules it: not the scheduler, not a timer, not a startup hook.

**Order of work.** Preparation that touches no database and not the running API may start on `feature/11-layer1` before v1.1.0:
- the Drizzle setup and schema files;
- the shared price parser with fixtures;
- the adapter interface changes;
- the fitness-check logic with unit tests.

No migration is applied, no ingestion runs, and `PRICE_FILES_MODE` stays `off`. Everything that writes to a database starts after
v1.1.0 is merged.
