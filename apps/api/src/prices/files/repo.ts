import type { Database } from 'better-sqlite3';
import { and, eq, inArray, lt, notInArray, sql } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../../db/drizzle';
import { chainItems, chainSource, fitnessResults, ingestRuns, sourceFiles, storePrices, storePriceState } from '../../db/drizzle';
import { israelTime } from '../../transparency/adapters';
import type { ChainSourceState, CheckResult } from './fitness';
import type { PriceRecord } from './price-record';
import { emitPriceChange } from '../change-events';

/**
 * Writes of the price-file ingestion (docs/PHASE11_LAYER1_DESIGN.md, sections 4 and 5), through Drizzle on the API's better-sqlite3
 * handle. Every apply is one synchronous transaction: a reader (WAL) sees a store's previous rows or its new ones, never half of a
 * file. `price_cache` (PriceIL's) is never written here. What to apply, and when, is decided by the ingestion pass (ingest.ts).
 */

export type Orm = BetterSQLite3Database<typeof schema>;
export type PriceFileKind = 'PriceFull' | 'Price';
export type FileStatus = 'applied' | 'unchanged' | 'rejected' | 'failed';
export type StoreState = typeof storePriceState.$inferSelect;

export interface FileMeta {
  chainId: string;
  fileStoreId: string | null;
  kind: PriceFileKind;
  fileName: string;
  publishedAt: Date;
  /** sha-256 of the downloaded (compressed) bytes */
  hash: string;
  bytes: number;
}

/** rows per INSERT statement (design note, section 5: well under SQLite's variable limit) */
export const CHUNK = 500;
const DAY = 86_400_000;
/** how long each kind of record is kept (design note, section 5) */
export const RETENTION = { sourceFilesDays: 14, fitnessDays: 30, runsDays: 30, chainItemsDays: 30, unmappedStoreDays: 7 } as const;

/** PriceUpdateTime as published (Israel local time, no zone: "2026-12-04T11:39:41.000" or "2026-12-04 11:39") → ISO UTC; null when unreadable */
export function localToUtc(s: string | null): string | null {
  const m = s ? /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/.exec(s) : null;
  return m ? israelTime(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)).toISOString() : null;
}

/** one record per barcode (the last one of the file wins), so a file that lists a code twice cannot break the store's primary key */
function byBarcode(records: Iterable<PriceRecord>): PriceRecord[] {
  const m = new Map<string, PriceRecord>();
  for (const r of records) m.set(r.barcode, r);
  return [...m.values()];
}

function chunks<T>(xs: T[], n = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export class PriceFileRepository {
  readonly orm: Orm;
  constructor(private readonly raw: Database) {
    this.orm = drizzle(raw, { schema });
  }

  // ---------- runs and files ----------

  startRun(chainId: string, mode: 'full' | 'delta', now: Date): number {
    return this.orm.insert(ingestRuns).values({ chainId, mode, startedAt: now.toISOString() }).returning({ id: ingestRuns.id }).get().id;
  }

  finishRun(runId: number, ok: boolean, stats: Record<string, number>, now: Date) {
    this.orm.update(ingestRuns).set({ finishedAt: now.toISOString(), ok, stats }).where(eq(ingestRuns.id, runId)).run();
  }

  /** records a file that was not applied (unchanged, rejected, failed), or the applied one inside its transaction; returns its id */
  recordFile(runId: number, f: FileMeta, status: FileStatus, now: Date, reason: string | null = null, stats: Record<string, number> | null = null, orm: Orm = this.orm): number {
    const row = { runId, chainId: f.chainId, fileStoreId: f.fileStoreId, kind: f.kind, fileName: f.fileName, publishedAt: f.publishedAt.toISOString(), fetchedAt: now.toISOString(), hash: f.hash, bytes: f.bytes, status, reason, stats };
    // a file seen again (listed in a later run) keeps one row, with its latest outcome
    return orm
      .insert(sourceFiles)
      .values(row)
      .onConflictDoUpdate({ target: [sourceFiles.chainId, sourceFiles.fileName], set: { runId, fetchedAt: row.fetchedAt, hash: f.hash, bytes: f.bytes, status, reason, stats } })
      .returning({ id: sourceFiles.id })
      .get().id;
  }

  recordFitness(runId: number | null, chainId: string, storeId: string | null, results: readonly CheckResult[], now: Date) {
    if (!results.length) return;
    this.orm
      .insert(fitnessResults)
      .values(results.map((r) => ({ runId, chainId, storeId, check: r.check, value: r.value, threshold: r.threshold, passed: r.passed, checkedAt: now.toISOString() })))
      .run();
  }

  // ---------- reads ----------

  stateOf(storeIds: readonly string[]): Map<string, StoreState> {
    if (!storeIds.length) return new Map();
    return new Map(this.orm.select().from(storePriceState).where(inArray(storePriceState.storeId, [...storeIds])).all().map((s) => [s.storeId, s]));
  }

  /** true when every one of these stores already holds a full file with this hash (the hash skip, design note section 4) */
  isUnchanged(storeIds: readonly string[], hash: string): boolean {
    const states = this.stateOf(storeIds);
    return storeIds.length > 0 && storeIds.every((id) => states.get(id)?.fullHash === hash);
  }

  /** a store's current prices (barcode → price) and their count: the "previous file" of fitness checks F2 and F3 */
  currentPrices(storeId: string): { items: number; prices: Map<string, number> } {
    const rows = this.orm.select({ barcode: storePrices.barcode, price: storePrices.price }).from(storePrices).where(eq(storePrices.storeId, storeId)).all();
    return { items: rows.length, prices: new Map(rows.map((r) => [r.barcode, r.price])) };
  }

  /** a store's barcodes and prices (C3's overlap and C4's ratio at the chain's reference store) */
  pricesOf(storeId: string): Map<string, number> {
    return this.currentPrices(storeId).prices;
  }

  /** of these DB stores, those with a promotions file (Phase 10) published since `since`: fitness check C5 */
  promoCurrent(chainId: string, storeIds: readonly string[], since: Date): number {
    if (!storeIds.length) return 0;
    const ids = sql.join(
      storeIds.map((id) => sql`${id}`),
      sql`, `,
    );
    return this.orm.get<{ n: number }>(sql`SELECT count(*) AS n FROM promo_source_files WHERE chain_id = ${chainId} AND status = 'ok' AND published_at >= ${since.toISOString()} AND store_id IN (${ids})`).n;
  }

  /** stores whose full file was published since `since` (kept by the cleanup for a while after leaving the compared areas) */
  storesWithFullSince(since: Date): string[] {
    return this.orm
      .select({ id: storePriceState.storeId })
      .from(storePriceState)
      .where(sql`${storePriceState.fullPublishedAt} >= ${since.toISOString()}`)
      .all()
      .map((r) => r.id);
  }

  /**
   * Regular prices of these barcodes at these stores, for the compare path (design note section 7): store id → barcode → price
   * (per 100 g when weighted) and the item's own update time. A barcode a store's file does not list is simply absent.
   */
  pricesAt(storeIds: readonly string[], barcodes: readonly string[]): Map<string, Map<string, { price: number; priceUpdatedAt: string | null }>> {
    const out = new Map<string, Map<string, { price: number; priceUpdatedAt: string | null }>>();
    if (!storeIds.length || !barcodes.length) return out;
    for (const part of chunks([...barcodes])) {
      const rows = this.orm
        .select({ storeId: storePrices.storeId, barcode: storePrices.barcode, price: storePrices.price, priceUpdatedAt: storePrices.priceUpdatedAt })
        .from(storePrices)
        .where(and(inArray(storePrices.storeId, [...storeIds]), inArray(storePrices.barcode, part)))
        .all();
      for (const r of rows) (out.get(r.storeId) ?? out.set(r.storeId, new Map()).get(r.storeId)!).set(r.barcode, { price: r.price, priceUpdatedAt: r.priceUpdatedAt });
    }
    return out;
  }

  /** per chain, for /v1/status: stores with price rows, stores served from files, the newest full and delta file */
  chainSummary(chainId: string): { stores: number; storesOnFiles: number; lastFullAt: string | null; lastDeltaAt: string | null } {
    return this.orm.get<{ stores: number; storesOnFiles: number; lastFullAt: string | null; lastDeltaAt: string | null }>(sql`
      SELECT count(*) AS stores,
             coalesce(sum(served_from = 'files'), 0) AS storesOnFiles,
             max(full_published_at) AS lastFullAt,
             max(delta_published_at) AS lastDeltaAt
      FROM store_price_state WHERE chain_id = ${chainId}`);
  }

  /** the failing chain-level checks of the chain's newest pass (ids), for /v1/status */
  failingChecks(chainId: string): string[] {
    const last = this.orm.get<{ run: number | null }>(sql`SELECT max(run_id) AS run FROM fitness_results WHERE chain_id = ${chainId} AND store_id IS NULL AND "check" <> 'C6'`);
    if (last.run === null) return [];
    return this.orm
      .all<{ check: string }>(sql`SELECT DISTINCT "check" FROM fitness_results WHERE run_id = ${last.run} AND chain_id = ${chainId} AND store_id IS NULL AND passed = 0 ORDER BY "check"`)
      .map((r) => r.check);
  }

  /** the newest agreement check (C6) of a chain, for /v1/status */
  lastAgreement(chainId: string): { checkedAt: string; passed: boolean; value: number | null } | null {
    const row = this.orm
      .select({ checkedAt: fitnessResults.checkedAt, passed: fitnessResults.passed, value: fitnessResults.value })
      .from(fitnessResults)
      .where(and(eq(fitnessResults.chainId, chainId), eq(fitnessResults.check, 'C6')))
      .orderBy(sql`${fitnessResults.checkedAt} DESC`)
      .limit(1)
      .get();
    return row ?? null;
  }

  /**
   * Shadow mode's price differences (design note section 11): over the (store, barcode) pairs that PriceIL priced as exact in
   * `price_cache` and that the store's file lists, the relative differences |file − PriceIL| / PriceIL. No PriceIL call: only what
   * the cache already holds.
   */
  shadowDiffs(chainId: string, limit = 5000): number[] {
    return this.orm
      .all<{ d: number }>(sql`
        SELECT abs(sp.price - pc.price) / pc.price AS d
        FROM price_cache pc
        JOIN store_price_state st ON st.store_id = pc.store_id AND st.chain_id = ${chainId}
        JOIN store_prices sp ON sp.store_id = pc.store_id AND sp.barcode = pc.item_code
        WHERE pc.match_kind = 'exact' AND pc.price > 0
        ORDER BY pc.fetched_at DESC
        LIMIT ${limit}`)
      .map((r) => r.d);
  }

  /**
   * Agreement-check pairs (C6): (store, product, barcode, file price) at the chain's stores that PriceIL priced as exact and whose
   * file lists the same barcode, newest PriceIL answer first. Taken from as few stores as possible (the stores with the most pairs
   * first), so that re-asking PriceIL costs few requests.
   */
  agreementPairs(chainId: string, n: number): Array<{ storeId: string; productId: string; barcode: string; filePrice: number; cachedPrice: number; fetchedAt: string }> {
    const rows = this.orm.all<{ storeId: string; productId: string; barcode: string; filePrice: number; cachedPrice: number; fetchedAt: string }>(sql`
      SELECT pc.store_id AS storeId, pc.product_id AS productId, pc.item_code AS barcode, sp.price AS filePrice, pc.price AS cachedPrice, pc.fetched_at AS fetchedAt
      FROM price_cache pc
      JOIN store_price_state st ON st.store_id = pc.store_id AND st.chain_id = ${chainId}
      JOIN store_prices sp ON sp.store_id = pc.store_id AND sp.barcode = pc.item_code
      WHERE pc.match_kind = 'exact' AND pc.price > 0
      ORDER BY pc.fetched_at DESC, pc.store_id, pc.product_id`);
    const byStore = new Map<string, typeof rows>();
    for (const r of rows) (byStore.get(r.storeId) ?? byStore.set(r.storeId, []).get(r.storeId)!).push(r);
    const out: typeof rows = [];
    for (const list of [...byStore.values()].sort((a, b) => b.length - a.length || a[0].storeId.localeCompare(b[0].storeId))) {
      for (const r of list) {
        if (out.length >= n) return out;
        out.push(r);
      }
    }
    return out;
  }

  // ---------- the chain's source ----------

  /** a chain's source state; a chain never seen starts on PriceIL, unpinned, with no agreement result */
  chainSourceOf(chainId: string): ChainSourceState & { since: string | null } {
    const row = this.orm.select().from(chainSource).where(eq(chainSource.chainId, chainId)).get();
    return row
      ? { servedFrom: row.servedFrom, reason: row.reason, passStreak: row.passStreak, agreementPassedAt: row.agreementPassedAt, pinned: row.pinned, since: row.since }
      : { servedFrom: 'priceil', reason: null, passStreak: 0, agreementPassedAt: null, pinned: false, since: null };
  }

  /** stores the chain's next state; `since` moves only when the source changes */
  setChainSource(chainId: string, next: ChainSourceState, now: Date) {
    const prev = this.chainSourceOf(chainId);
    const since = prev.since && prev.servedFrom === next.servedFrom ? prev.since : now.toISOString();
    const row = { servedFrom: next.servedFrom, since, reason: next.reason, passStreak: next.passStreak, agreementPassedAt: next.agreementPassedAt, pinned: next.pinned };
    this.orm.insert(chainSource).values({ chainId, ...row }).onConflictDoUpdate({ target: chainSource.chainId, set: row }).run();
  }

  // ---------- applying files ----------

  /**
   * A full file for one chain branch, written to every DB store mapped to it, in one transaction (design note, section 5): the stores'
   * rows are replaced, the chain's items upserted, the promotion shortcuts recomputed, the file recorded as applied and the stores'
   * state set (deltas start again from this file). If anything throws, nothing changes.
   */
  applyFull(runId: number, f: FileMeta, storeIds: readonly string[], records: Iterable<PriceRecord>, now: Date, stats: Record<string, number> | null = null): number {
    const items = byBarcode(records);
    const id = this.orm.transaction((tx) => {
      const fileId = this.recordFile(runId, f, 'applied', now, null, stats, tx);
      tx.delete(storePrices).where(inArray(storePrices.storeId, [...storeIds])).run();
      for (const storeId of storeIds) this.insertPrices(tx, storeId, items, fileId, false);
      this.upsertChainItems(tx, f.chainId, items, now);
      this.recomputeShortcuts(tx, storeIds, now);
      for (const storeId of storeIds) {
        const state = { chainId: f.chainId, fileStoreId: f.fileStoreId ?? '', fullFileId: fileId, fullHash: f.hash, fullPublishedAt: f.publishedAt.toISOString(), deltaPublishedAt: null, deltaGapSince: null, servedFrom: 'files' as const, reason: null };
        tx.insert(storePriceState).values({ storeId, ...state }).onConflictDoUpdate({ target: storePriceState.storeId, set: state }).run();
      }
      return fileId;
    });
    emitPriceChange(this.raw, storeIds);
    return id;
  }

  /**
   * A Price (delta) file: upserts of the changed items for the mapped stores, in one transaction. A delta never deletes a row;
   * removals arrive with the next full file. Only for stores that already hold a full file. Ordering and the gap rule are the pass's.
   */
  applyDelta(runId: number, f: FileMeta, storeIds: readonly string[], records: Iterable<PriceRecord>, now: Date, stats: Record<string, number> | null = null): number {
    const states = this.stateOf(storeIds);
    const missing = storeIds.filter((id) => !states.has(id));
    if (missing.length) throw new Error(`delta ${f.fileName}: no full file applied yet for store(s) ${missing.join(', ')}`);
    const items = byBarcode(records);
    const id = this.orm.transaction((tx) => {
      const fileId = this.recordFile(runId, f, 'applied', now, null, stats, tx);
      for (const storeId of storeIds) this.insertPrices(tx, storeId, items, fileId, true);
      this.upsertChainItems(tx, f.chainId, items, now);
      this.recomputeShortcuts(tx, storeIds, now);
      tx.update(storePriceState).set({ deltaPublishedAt: f.publishedAt.toISOString() }).where(inArray(storePriceState.storeId, [...storeIds])).run();
      return fileId;
    });
    emitPriceChange(this.raw, storeIds);
    return id;
  }

  /** a delta failed: later deltas of these stores wait for the next full file (the gap rule, design note section 4) */
  markGap(storeIds: readonly string[], since: Date) {
    if (!storeIds.length) return;
    this.orm
      .update(storePriceState)
      .set({ deltaGapSince: since.toISOString() })
      .where(and(inArray(storePriceState.storeId, [...storeIds]), sql`${storePriceState.deltaGapSince} IS NULL`))
      .run();
  }

  /** the store-level source (fitness check S1 and the like): files, or PriceIL with the failing check ids */
  setServedFrom(storeIds: readonly string[], servedFrom: 'files' | 'priceil', reason: string | null) {
    if (!storeIds.length) return;
    this.orm.update(storePriceState).set({ servedFrom, reason }).where(inArray(storePriceState.storeId, [...storeIds])).run();
  }

  private insertPrices(tx: Orm, storeId: string, items: PriceRecord[], fileId: number, upsert: boolean) {
    for (const part of chunks(items)) {
      const q = tx.insert(storePrices).values(part.map((r) => ({ storeId, barcode: r.barcode, price: r.price, priceUpdatedAt: localToUtc(r.priceUpdatedAtLocal), sourceFileId: fileId })));
      if (upsert)
        q.onConflictDoUpdate({
          target: [storePrices.storeId, storePrices.barcode],
          set: { price: sql`excluded.price`, priceUpdatedAt: sql`excluded.price_updated_at`, sourceFileId: sql`excluded.source_file_id` },
        }).run();
      else q.run();
    }
  }

  private upsertChainItems(tx: Orm, chainId: string, items: PriceRecord[], now: Date) {
    const at = now.toISOString();
    for (const part of chunks(items)) {
      tx.insert(chainItems)
        .values(part.map((r) => ({ chainId, barcode: r.barcode, name: r.name, manufacturer: r.manufacturer, unitOfMeasure: r.unitOfMeasure, quantity: r.quantity, isWeighted: r.isWeighted, internalCode: r.internalCode, firstSeen: at, lastSeen: at })))
        .onConflictDoUpdate({
          target: [chainItems.chainId, chainItems.barcode],
          // first_seen stays
          set: {
            name: sql`excluded.name`,
            manufacturer: sql`excluded.manufacturer`,
            unitOfMeasure: sql`excluded.unit_of_measure`,
            quantity: sql`excluded.quantity`,
            isWeighted: sql`excluded.is_weighted`,
            internalCode: sql`excluded.internal_code`,
            lastSeen: sql`excluded.last_seen`,
          },
        })
        .run();
    }
  }

  /**
   * The promotion shortcut columns of these stores' rows, from the Phase 10 promotion tables (which stay authoritative): the best
   * simple unit price for everyone (club '0') and for a club, among the promotions running now that apply to one unit with no
   * minimum purchase (a unit price, or a percentage off the regular price). Weighted items get none: their rows are per 100 g, and the
   * promotion tables do not say per what weight a weighted item's promotion price is (DECISIONS.md, D-39).
   */
  recomputeShortcuts(tx: Orm, storeIds: readonly string[], now: Date) {
    if (!storeIds.length) return;
    const at = now.toISOString();
    const ids = sql.join(
      storeIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const unit = sql`CASE p.rule WHEN 'unit_price' THEN p.discounted_price ELSE round(sp.price * (1 - p.discount_rate / 100.0), 2) END`;
    /** one field of the best running offer for this row (scalar subquery; the lowest unit price, the later end on a tie) */
    const best = (club: 'public' | 'club', field: 'unit' | 'club_id' | 'ends_at') => sql`(
      SELECT ${field === 'unit' ? unit : field === 'club_id' ? sql`p.club_id` : sql`p.ends_at`}
      FROM promotion_stores ps
      JOIN promotion_items pi ON pi.promo_key = ps.promo_key
      JOIN promotions p ON p.promo_key = ps.promo_key
      WHERE ps.store_id = sp.store_id AND pi.barcode = sp.barcode
        AND p.rule IN ('unit_price', 'percent') AND (p.min_qty IS NULL OR p.min_qty <= 1) AND p.min_purchase IS NULL
        AND p.starts_at <= ${at} AND p.ends_at > ${at}
        AND ${club === 'public' ? sql`p.club_id = '0'` : sql`p.club_id <> '0'`}
      ORDER BY ${unit}, p.ends_at DESC LIMIT 1)`;
    const weighted = sql`EXISTS (SELECT 1 FROM chain_items ci JOIN stores s ON s.chain_id = ci.chain_id WHERE s.id = sp.store_id AND ci.barcode = sp.barcode AND ci.is_weighted = 1)`;
    const unlessWeighted = (v: ReturnType<typeof sql>) => sql`CASE WHEN ${weighted} THEN NULL ELSE ${v} END`;
    tx.run(sql`
      UPDATE store_prices AS sp SET
        promo_price   = ${unlessWeighted(best('public', 'unit'))},
        promo_ends_at = ${unlessWeighted(best('public', 'ends_at'))},
        club_price    = ${unlessWeighted(best('club', 'unit'))},
        club_id       = ${unlessWeighted(best('club', 'club_id'))},
        club_ends_at  = ${unlessWeighted(best('club', 'ends_at'))}
      WHERE sp.store_id IN (${ids})`);
  }

  /** after the promotions of these stores were replaced (Phase 10's ingest): their shortcut columns follow, in one transaction */
  refreshShortcuts(storeIds: readonly string[], now: Date) {
    this.orm.transaction((tx) => this.recomputeShortcuts(tx, storeIds, now));
  }

  // ---------- orphan cleanup ----------

  /**
   * The end of each daily pass (design note, section 5), in one transaction: the price rows and state of stores no longer kept
   * (`keepStoreIds`: mapped and in a compared area within the last 7 days, worked out by the pass), chain items not seen for 30 days,
   * source files older than 14 days, fitness results and runs older than 30. Store deletion itself cascades.
   */
  cleanup(now: Date, keepStoreIds: readonly string[]) {
    const before = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
    const out = this.orm.transaction((tx) => {
      const keep = [...keepStoreIds];
      const prices = keep.length ? tx.delete(storePrices).where(notInArray(storePrices.storeId, keep)).run() : tx.delete(storePrices).run();
      const states = keep.length ? tx.delete(storePriceState).where(notInArray(storePriceState.storeId, keep)).run() : tx.delete(storePriceState).run();
      const items = tx.delete(chainItems).where(lt(chainItems.lastSeen, before(RETENTION.chainItemsDays))).run();
      // a source file still behind a store's current rows stays, however old (the store keeps its last good file)
      const files = tx
        .delete(sourceFiles)
        .where(and(lt(sourceFiles.fetchedAt, before(RETENTION.sourceFilesDays)), sql`${sourceFiles.id} NOT IN (SELECT full_file_id FROM store_price_state)`, sql`${sourceFiles.id} NOT IN (SELECT DISTINCT source_file_id FROM store_prices)`))
        .run();
      const fitness = tx.delete(fitnessResults).where(lt(fitnessResults.checkedAt, before(RETENTION.fitnessDays))).run();
      const runs = tx
        .delete(ingestRuns)
        .where(and(lt(ingestRuns.startedAt, before(RETENTION.runsDays)), sql`${ingestRuns.id} NOT IN (SELECT run_id FROM source_files)`, sql`${ingestRuns.id} NOT IN (SELECT run_id FROM fitness_results WHERE run_id IS NOT NULL)`))
        .run();
      return { prices: prices.changes, states: states.changes, chainItems: items.changes, sourceFiles: files.changes, fitness: fitness.changes, runs: runs.changes };
    });
    if (out.prices) emitPriceChange(this.raw, 'all');
    return out;
  }
}
