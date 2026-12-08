import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Db } from '../db/schema';
import { emitPriceChange } from '../prices/change-events';

/** a promotion as parsed from a PromoFull file, already mapped to an engine rule (see ./parse.ts) */
export interface ParsedPromotion {
  promoId: string;
  description: string;
  /** '0' = all customers; otherwise the chain's club code */
  clubId: string;
  rewardType: string;
  rule: 'bundle' | 'percent' | 'unit_price';
  discountedPrice: number | null;
  discountRate: number | null;
  minQty: number | null;
  maxQty: number | null;
  minPurchase: number | null;
  maxApplications: number | null;
  startsAt: Date;
  endsAt: Date;
  barcodes: string[];
  /** promotion-level fields as published, for diagnostics */
  raw: Record<string, string>;
}

export interface StoredPromotion extends Omit<ParsedPromotion, 'raw' | 'barcodes'> {
  promoKey: string;
  chainId: string;
  /** the promotion's barcodes among those asked for */
  barcodes: string[];
}

export interface SourceFile {
  chainId: string;
  /** the chain's own store number */
  fileStoreId: string;
  /** the DB stores this file store maps to (data/transparency-stores.json) */
  storeIds: string[];
  fileName: string;
  publishedAt: Date;
  fetchedAt: Date;
  /** sha-256 of the downloaded bytes */
  hash: string;
}

export interface StorePromotions {
  /** when the chain published the file these promotions came from */
  publishedAt: Date;
  promos: StoredPromotion[];
}

/** same content, same key: the definition is stored once per chain however many branches publish it */
export function promoKey(chainId: string, p: ParsedPromotion): string {
  const content = JSON.stringify([
    p.promoId, p.description, p.clubId, p.rewardType, p.rule, p.discountedPrice, p.discountRate, p.minQty, p.maxQty, p.minPurchase,
    p.maxApplications, p.startsAt.toISOString(), p.endsAt.toISOString(), [...new Set(p.barcodes)].sort(),
  ]);
  return `${chainId}:${createHash('sha256').update(content).digest('hex').slice(0, 24)}`;
}

const list = (xs: string[]) => sql<boolean>`(SELECT value FROM json_each(${JSON.stringify(xs)}))`;
const EPOCH = new Date(0).toISOString();

/**
 * SQLite access for the transparency promotions (migration 008). No history: a store's new file replaces its links, and a
 * definition no store links to any more is deleted in the same transaction.
 */
export class PromotionRepository {
  constructor(private db: Db) {}

  /** the hash of the last file stored for this DB store (checksum skip) */
  async lastHash(chainId: string, storeId: string): Promise<string | null> {
    const r = await this.db.selectFrom('promo_source_files').select(['hash', 'status']).where('chain_id', '=', chainId).where('store_id', '=', storeId).executeTakeFirst();
    return r && r.status === 'ok' ? r.hash : null;
  }

  /** stores one store file's promotions for every DB store it maps to, replacing what those stores had */
  async replaceStoreFile(f: SourceFile, promos: ParsedPromotion[], stats: Record<string, number>): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const keys: string[] = [];
      for (const p of promos) {
        const key = promoKey(f.chainId, p);
        keys.push(key);
        const inserted = await trx
          .insertInto('promotions')
          .values({
            promo_key: key,
            chain_id: f.chainId,
            promo_id: p.promoId,
            description: p.description,
            club_id: p.clubId,
            reward_type: p.rewardType,
            rule: p.rule,
            discounted_price: p.discountedPrice,
            discount_rate: p.discountRate,
            min_qty: p.minQty,
            max_qty: p.maxQty,
            min_purchase: p.minPurchase,
            max_applications: p.maxApplications,
            starts_at: p.startsAt.toISOString(),
            ends_at: p.endsAt.toISOString(),
            raw_conditions: JSON.stringify(p.raw),
          })
          .onConflict((oc) => oc.column('promo_key').doNothing())
          .executeTakeFirst();
        if (Number(inserted.numInsertedOrUpdatedRows ?? 0) > 0)
          for (const b of new Set(p.barcodes)) await trx.insertInto('promotion_items').values({ promo_key: key, barcode: b }).onConflict((oc) => oc.doNothing()).execute();
      }
      await trx.deleteFrom('promotion_stores').where(sql<boolean>`store_id IN ${list(f.storeIds)}`).execute();
      for (const storeId of f.storeIds) {
        for (const key of new Set(keys)) await trx.insertInto('promotion_stores').values({ promo_key: key, store_id: storeId }).onConflict((oc) => oc.doNothing()).execute();
        const row = {
          chain_id: f.chainId,
          store_id: storeId,
          file_store_id: f.fileStoreId,
          file_name: f.fileName,
          published_at: f.publishedAt.toISOString(),
          fetched_at: f.fetchedAt.toISOString(),
          hash: f.hash,
          status: 'ok' as const,
          error: null,
          stats: JSON.stringify(stats),
        };
        await trx.insertInto('promo_source_files').values(row).onConflict((oc) => oc.columns(['chain_id', 'store_id']).doUpdateSet(row)).execute();
      }
      await trx.deleteFrom('promotions').where(sql<boolean>`NOT EXISTS (SELECT 1 FROM promotion_stores s WHERE s.promo_key = promotions.promo_key)`).execute();
    });
    // the fast path's snapshots drop what they hold for these stores
    emitPriceChange(this.db, f.storeIds);
  }

  /** the file was the same as last time: only the download time moves (its promotions and publish time stay) */
  async markUnchanged(chainId: string, storeIds: string[], fetchedAt: Date): Promise<void> {
    await this.db.updateTable('promo_source_files').set({ fetched_at: fetchedAt.toISOString() }).where('chain_id', '=', chainId).where(sql<boolean>`store_id IN ${list(storeIds)}`).execute();
  }

  /**
   * a download or parse failed: the stores keep their previous promotions (the comparison stops using them once the file they came
   * from is older than the age limit); a store with no earlier file gets a failed row with no promotions
   */
  async recordFailure(f: Omit<SourceFile, 'hash' | 'publishedAt'>, error: string): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      for (const storeId of f.storeIds) {
        const done = await trx
          .updateTable('promo_source_files')
          .set({ status: 'failed', error: error.slice(0, 500), fetched_at: f.fetchedAt.toISOString() })
          .where('chain_id', '=', f.chainId)
          .where('store_id', '=', storeId)
          .executeTakeFirst();
        if (Number(done.numUpdatedRows) === 0)
          await trx
            .insertInto('promo_source_files')
            .values({ chain_id: f.chainId, store_id: storeId, file_store_id: f.fileStoreId, file_name: f.fileName, published_at: EPOCH, fetched_at: f.fetchedAt.toISOString(), hash: '', status: 'failed', error: error.slice(0, 500) })
            .execute();
      }
    });
    emitPriceChange(this.db, f.storeIds);
  }

  /**
   * The promotions in force at these stores for these barcodes: started, not ended, from a file published at most `maxAgeHours`
   * ago. Stores with no such file are absent (the comparison then shows regular prices, "not current").
   */
  async forStores(storeIds: string[], barcodes: string[], now: Date, maxAgeHours: number): Promise<Map<string, StorePromotions>> {
    const out = new Map<string, StorePromotions>();
    if (!storeIds.length) return out;
    const oldest = new Date(now.getTime() - maxAgeHours * 3_600_000).toISOString();
    const files = await this.db.selectFrom('promo_source_files').select(['store_id', 'published_at']).where(sql<boolean>`store_id IN ${list(storeIds)}`).where('published_at', '>=', oldest).execute();
    for (const f of files) out.set(f.store_id, { publishedAt: new Date(f.published_at), promos: [] });
    if (!out.size || !barcodes.length) return out;
    const iso = now.toISOString();
    const rows = await this.db
      .selectFrom('promotion_stores as s')
      .innerJoin('promotions as p', 'p.promo_key', 's.promo_key')
      .innerJoin('promotion_items as i', 'i.promo_key', 'p.promo_key')
      .select([
        's.store_id', 'p.promo_key', 'p.chain_id', 'p.promo_id', 'p.description', 'p.club_id', 'p.reward_type', 'p.rule', 'p.discounted_price', 'p.discount_rate',
        'p.min_qty', 'p.max_qty', 'p.min_purchase', 'p.max_applications', 'p.starts_at', 'p.ends_at', 'i.barcode',
      ])
      .where(sql<boolean>`s.store_id IN ${list([...out.keys()])}`)
      .where(sql<boolean>`i.barcode IN ${list(barcodes)}`)
      .where('p.starts_at', '<=', iso)
      .where('p.ends_at', '>=', iso)
      // a fixed order (promotion key, then barcode), so the optimiser sees the same list on every run and on both compare paths
      // (Phase 11 Layer 3, D-48: the fast path's snapshot builds the same order in memory)
      .orderBy('s.store_id')
      .orderBy('p.promo_key')
      .orderBy('i.barcode')
      .execute();
    const byStore = new Map<string, Map<string, StoredPromotion>>();
    for (const r of rows) {
      const m = byStore.get(r.store_id) ?? byStore.set(r.store_id, new Map()).get(r.store_id)!;
      const p =
        m.get(r.promo_key) ??
        m
          .set(r.promo_key, {
            promoKey: r.promo_key,
            chainId: r.chain_id,
            promoId: r.promo_id,
            description: r.description,
            clubId: r.club_id,
            rewardType: r.reward_type,
            rule: r.rule,
            discountedPrice: r.discounted_price,
            discountRate: r.discount_rate,
            minQty: r.min_qty,
            maxQty: r.max_qty,
            minPurchase: r.min_purchase,
            maxApplications: r.max_applications,
            startsAt: new Date(r.starts_at),
            endsAt: new Date(r.ends_at),
            barcodes: [],
          })
          .get(r.promo_key)!;
      p.barcodes.push(r.barcode);
    }
    for (const [storeId, m] of byStore) out.get(storeId)!.promos = [...m.values()];
    return out;
  }

  /** per chain: stores with a file, newest/oldest publish time, failed stores, definitions and items stored, skip counts summed */
  async summary(): Promise<
    Array<{ chainId: string; stores: number; failedStores: number; newestPublishedAt: string | null; oldestPublishedAt: string | null; lastFetchedAt: string | null; promotions: number; items: number; skipped: Record<string, number> }>
  > {
    const files = await this.db.selectFrom('promo_source_files').select(['chain_id', 'status', 'published_at', 'fetched_at', 'stats']).execute();
    const defs = await this.db
      .selectFrom('promotions as p')
      .leftJoin('promotion_items as i', 'i.promo_key', 'p.promo_key')
      .select((eb) => ['p.chain_id', eb.fn.count<number>('p.promo_key').distinct().as('promotions'), eb.fn.count<number>('i.barcode').as('items')])
      .groupBy('p.chain_id')
      .execute();
    const chains = new Set([...files.map((f) => f.chain_id), ...defs.map((d) => d.chain_id)]);
    return [...chains].sort().map((chainId) => {
      const fs = files.filter((f) => f.chain_id === chainId);
      const ok = fs.filter((f) => f.status === 'ok' || f.published_at !== EPOCH).map((f) => f.published_at).sort();
      const skipped: Record<string, number> = {};
      for (const f of fs) {
        try {
          for (const [k, v] of Object.entries(JSON.parse(f.stats) as Record<string, number>)) if (k.startsWith('skipped_')) skipped[k.slice(8)] = (skipped[k.slice(8)] ?? 0) + v;
        } catch {
          /* bad stats are only diagnostics */
        }
      }
      const d = defs.find((x) => x.chain_id === chainId);
      return {
        chainId,
        stores: fs.length,
        failedStores: fs.filter((f) => f.status === 'failed').length,
        newestPublishedAt: ok.at(-1) ?? null,
        oldestPublishedAt: ok[0] ?? null,
        lastFetchedAt: fs.map((f) => f.fetched_at).sort().at(-1) ?? null,
        promotions: Number(d?.promotions ?? 0),
        items: Number(d?.items ?? 0),
        skipped,
      };
    });
  }
}
