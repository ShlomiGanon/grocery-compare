import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Db } from '../db/schema';

import { emitPriceChange } from './change-events';

export type MatchKind = 'exact' | 'name' | 'borrowed' | 'missing';

/** One cached answer: what a store charges for a product (or that it does not carry it), and when that was learned. */
export interface CachedPrice {
  storeId: string;
  productId: string;
  /** source units: per unit, or per 100 g for weighted products; null when the store does not carry the product */
  price: number | null;
  matchKind: MatchKind;
  itemCode: string | null;
  itemName: string | null;
  fetchedAt: Date;
}

export interface FetchJob {
  storeId: string;
  productIds: string[];
  /** lower runs first */
  priority: number;
}

export interface DueJob extends FetchJob {
  basketHash: string;
  attempts: number;
}

/** order-independent id of a set of products */
export const basketHash = (productIds: string[]) => createHash('sha1').update([...new Set(productIds)].sort().join(',')).digest('hex').slice(0, 16);

const ids = (xs: string[]) => sql<boolean>`(SELECT value FROM json_each(${JSON.stringify(xs)}))`;

/** SQLite access for the price cache, the background fetch jobs and the (anonymous) log of what users compare. */
export class PriceCacheRepository {
  constructor(private db: Db) {}

  /** cached answers for every (store, product) pair asked for; pairs never fetched are simply absent */
  async read(storeIds: string[], productIds: string[]): Promise<Map<string, Map<string, CachedPrice>>> {
    const out = new Map<string, Map<string, CachedPrice>>();
    if (!storeIds.length || !productIds.length) return out;
    const rows = await this.db
      .selectFrom('price_cache')
      .selectAll()
      .where(sql<boolean>`store_id IN ${ids(storeIds)}`)
      .where(sql<boolean>`product_id IN ${ids(productIds)}`)
      .execute();
    for (const r of rows) {
      const m = out.get(r.store_id) ?? out.set(r.store_id, new Map()).get(r.store_id)!;
      m.set(r.product_id, { storeId: r.store_id, productId: r.product_id, price: r.price, matchKind: r.match_kind, itemCode: r.item_code, itemName: r.item_name, fetchedAt: new Date(r.fetched_at) });
    }
    return out;
  }

  async write(rows: CachedPrice[]): Promise<void> {
    if (!rows.length) return;
    await this.db.transaction().execute(async (trx) => {
      for (const r of rows) {
        const v = { store_id: r.storeId, product_id: r.productId, price: r.price, match_kind: r.matchKind, item_code: r.itemCode, item_name: r.itemName, fetched_at: r.fetchedAt.toISOString() };
        await trx.insertInto('price_cache').values(v).onConflict((oc) => oc.columns(['store_id', 'product_id']).doUpdateSet({ price: v.price, match_kind: v.match_kind, item_code: v.item_code, item_name: v.item_name, fetched_at: v.fetched_at })).execute();
      }
    });
    emitPriceChange(this.db, [...new Set(rows.map((r) => r.storeId))]);
  }

  async count(): Promise<{ rows: number; oldest: string | null; newest: string | null }> {
    const r = await this.db.selectFrom('price_cache').select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.min('fetched_at').as('oldest'), eb.fn.max('fetched_at').as('newest')]).executeTakeFirstOrThrow();
    return { rows: Number(r.n), oldest: (r.oldest as string | null) ?? null, newest: (r.newest as string | null) ?? null };
  }

  /* ------------------------------------------------ fetch jobs ------------------------------------------------ */

  /**
   * Adds jobs, or makes existing ones more urgent: a queued job keeps the better (lower) priority and becomes due now; a finished or
   * failed job is queued again. Running jobs are left alone.
   */
  async enqueue(jobs: FetchJob[], now: Date): Promise<number> {
    if (!jobs.length) return 0;
    const at = now.toISOString();
    await this.db.transaction().execute(async (trx) => {
      for (const j of jobs) {
        const productIds = [...new Set(j.productIds)].sort();
        await trx
          .insertInto('fetch_jobs')
          .values({ store_id: j.storeId, basket_hash: basketHash(productIds), product_ids: JSON.stringify(productIds), priority: j.priority, status: 'queued', next_run_at: at, attempts: 0, last_error: null })
          .onConflict((oc) =>
            oc.columns(['store_id', 'basket_hash']).doUpdateSet({
              priority: sql<number>`MIN(fetch_jobs.priority, excluded.priority)`,
              status: sql<'queued'>`CASE WHEN fetch_jobs.status = 'running' THEN 'running' ELSE 'queued' END`,
              next_run_at: sql<string>`CASE WHEN fetch_jobs.status = 'running' THEN fetch_jobs.next_run_at ELSE MIN(fetch_jobs.next_run_at, excluded.next_run_at) END`,
              attempts: sql<number>`CASE WHEN fetch_jobs.status IN ('done', 'failed') THEN 0 ELSE fetch_jobs.attempts END`,
              updated_at: at,
            }),
          )
          .execute();
      }
    });
    return jobs.length;
  }

  /** due queued jobs, most valuable first, marked running */
  async takeDue(limit: number, now: Date): Promise<DueJob[]> {
    const at = now.toISOString();
    return this.db.transaction().execute(async (trx) => {
      const rows = await trx.selectFrom('fetch_jobs').selectAll().where('status', '=', 'queued').where('next_run_at', '<=', at).orderBy('priority').orderBy('next_run_at').limit(limit).execute();
      for (const r of rows) await trx.updateTable('fetch_jobs').set({ status: 'running', updated_at: at }).where('store_id', '=', r.store_id).where('basket_hash', '=', r.basket_hash).execute();
      return rows.map((r) => ({ storeId: r.store_id, basketHash: r.basket_hash, productIds: JSON.parse(r.product_ids) as string[], priority: r.priority, attempts: r.attempts }));
    });
  }

  async finish(job: DueJob, now: Date): Promise<void> {
    await this.db.updateTable('fetch_jobs').set({ status: 'done', last_error: null, updated_at: now.toISOString() }).where('store_id', '=', job.storeId).where('basket_hash', '=', job.basketHash).execute();
  }

  /** a failed attempt: queued again after `retryInMs`, or failed for good after `maxAttempts` */
  async fail(job: DueJob, error: string, now: Date, retryInMs: number, maxAttempts: number): Promise<void> {
    const attempts = job.attempts + 1;
    await this.db
      .updateTable('fetch_jobs')
      .set({ status: attempts >= maxAttempts ? 'failed' : 'queued', attempts, last_error: error.slice(0, 200), next_run_at: new Date(now.getTime() + retryInMs).toISOString(), updated_at: now.toISOString() })
      .where('store_id', '=', job.storeId)
      .where('basket_hash', '=', job.basketHash)
      .execute();
  }

  /** jobs left 'running' by a stopped process are queued again on start */
  async requeueRunning(now: Date): Promise<number> {
    const r = await this.db.updateTable('fetch_jobs').set({ status: 'queued', next_run_at: now.toISOString() }).where('status', '=', 'running').executeTakeFirst();
    return Number(r.numUpdatedRows);
  }

  /** cached prices fetched before `before` (stale: still used, refreshed in the background) */
  async countOlderThan(before: Date): Promise<number> {
    const r = await this.db.selectFrom('price_cache').select((eb) => eb.fn.countAll<number>().as('n')).where('fetched_at', '<', before.toISOString()).executeTakeFirstOrThrow();
    return Number(r.n);
  }

  async jobCounts(): Promise<Record<string, number>> {
    const rows = await this.db.selectFrom('fetch_jobs').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).groupBy('status').execute();
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  }

  /* ------------------------------------------------ compare log ------------------------------------------------ */

  async logCompare(productIds: string[], lat: number, lng: number, radiusKm: number, at: Date): Promise<void> {
    await this.db.insertInto('compare_log').values({ product_ids: JSON.stringify([...new Set(productIds)].sort()), lat, lng, radius_km: radiusKm, compared_at: at.toISOString() }).execute();
  }

  async comparesSince(since: Date): Promise<Array<{ productIds: string[]; lat: number; lng: number; radiusKm: number; comparedAt: Date }>> {
    const rows = await this.db.selectFrom('compare_log').selectAll().where('compared_at', '>=', since.toISOString()).orderBy('compared_at', 'desc').execute();
    return rows.map((r) => ({ productIds: JSON.parse(r.product_ids) as string[], lat: r.lat, lng: r.lng, radiusKm: r.radius_km, comparedAt: new Date(r.compared_at) }));
  }

  async pruneLog(before: Date): Promise<void> {
    await this.db.deleteFrom('compare_log').where('compared_at', '<', before.toISOString()).execute();
  }
}
