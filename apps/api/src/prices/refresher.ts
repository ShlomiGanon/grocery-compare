import { readFileSync } from 'node:fs';
import type { ProductRegistry } from '../catalog/registry';
import { backgroundUrgency } from '../providers/priceil/client';
import { barcodeCode } from '../providers/priceil/priceil-provider';
import type { StoreRepository } from '../repos/stores';
import { chainDiverseOrder } from '../compare/service';
import type { PriceFetcher } from './fetcher';
import type { FetchJob, PriceCacheRepository } from './price-cache';

export interface PopularBasket {
  name?: string;
  barcodes: string[];
  areas: Array<{ name?: string; lat: number; lng: number; radiusKm: number }>;
}

export interface RefresherConfig {
  PRICE_CACHE_TTL_HOURS: number;
  PRICEIL_BATCH_SIZE: number;
  REFRESH_PLAN_MINUTES: number;
  REFRESH_LOG_DAYS: number;
  REFRESH_STORES_PER_AREA: number;
  REFRESH_MAX_ATTEMPTS: number;
  CITY_LEVEL_MIN_DISTANCE_KM: number;
}

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/** reads the popular-baskets file; a missing or broken file means "no popular baskets" (logged) */
export function loadPopularBaskets(path: string, log?: Logger): PopularBasket[] {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { baskets?: PopularBasket[] };
    return (raw.baskets ?? []).filter((b) => Array.isArray(b.barcodes) && Array.isArray(b.areas));
  } catch (e) {
    log?.warn({ err: e instanceof Error ? e.message.replace(/[^ -~]/g, '?') : String(e) }, 'popular baskets file not read; only compared baskets are refreshed');
    return [];
  }
}

const DAY = 86_400_000;

/**
 * Keeps the price cache warm in the background, in the order of expected user value (on the free plan only ~18 breakdowns a minute
 * get through, so what is fetched first matters more than what is fetched at all):
 *  1. baskets users compared in the last REFRESH_LOG_DAYS days, in the areas and radii they used; each is worth the sum over its
 *     comparisons of exp(-age / 7 days), so recent and frequent baskets come first
 *  2. the popular baskets of POPULAR_BASKETS_FILE (worth 0.5 each: below anything compared in the last few days)
 * Within an area the stores go nearest first in the chain-diverse order the comparison uses, at most REFRESH_STORES_PER_AREA.
 * A (store, product) price is fetched when it was never fetched or is older than PRICE_CACHE_TTL_HOURS. Jobs that comparisons queue
 * (misses and stale prices of the basket a user is looking at) have priorities 0-2 and run before everything planned here (>= 10).
 */
export class PriceRefresher {
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;
  private lastPlan: { at: string; jobs: number } | null = null;
  private stats = { done: 0, failed: 0 };

  constructor(
    private d: {
      cache: PriceCacheRepository;
      fetcher: PriceFetcher;
      stores: StoreRepository;
      registry: ProductRegistry;
      sourceName: string;
      config: RefresherConfig;
      popular?: PopularBasket[];
      now?: () => Date;
      log?: Logger;
      sleep?: (ms: number) => Promise<void>;
    },
  ) {}

  private now() {
    return (this.d.now ?? (() => new Date()))();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const planEvery = this.d.config.REFRESH_PLAN_MINUTES * 60_000;
    const plan = async () => {
      try {
        await this.plan();
      } catch (e) {
        this.d.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'price refresh planning failed');
      }
      if (this.running) this.timers.push(unref(setTimeout(plan, planEvery)));
    };
    void this.d.cache.requeueRunning(this.now()).then(plan);
    void this.work();
  }

  stop(): void {
    this.running = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** the work loop: one job at a time (background work may hold only one of the source's connection slots anyway) */
  private async work(): Promise<void> {
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((r) => this.timers.push(unref(setTimeout(r, ms)))));
    while (this.running) {
      let ran = 0;
      try {
        ran = await this.runDue(1);
      } catch (e) {
        this.d.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'price refresh job failed');
      }
      if (!ran) await sleep(5000);
    }
  }

  /** runs up to `max` due jobs; returns how many ran */
  async runDue(max = 1): Promise<number> {
    const jobs = await this.d.cache.takeDue(max, this.now());
    for (const job of jobs) {
      try {
        const products = await this.d.registry.getProducts(job.productIds);
        const { priced } = await this.d.fetcher.sourceProducts(products.map((p) => ({ id: p.id, nameHe: p.nameHe })));
        if (priced.length) await this.d.fetcher.fetchStore(job.storeId, priced, { urgency: backgroundUrgency(), waitFinal: true });
        await this.d.cache.finish(job, this.now());
        this.stats.done++;
      } catch (e) {
        const retryInMs = 5 * 60_000 * 2 ** job.attempts;
        await this.d.cache.fail(job, e instanceof Error ? e.message : String(e), this.now(), retryInMs, this.d.config.REFRESH_MAX_ATTEMPTS);
        this.stats.failed++;
      }
    }
    return jobs.length;
  }

  /** queues every missing or stale price of the valuable baskets and areas; returns how many jobs were queued */
  async plan(): Promise<number> {
    const { config } = this.d;
    const now = this.now();
    const since = new Date(now.getTime() - config.REFRESH_LOG_DAYS * DAY);
    await this.d.cache.pruneLog(since);

    // 1. compared baskets, by value; the same basket in about the same area counts as one entry
    const entries = new Map<string, { productIds: string[]; lat: number; lng: number; radiusKm: number; value: number }>();
    for (const c of await this.d.cache.comparesSince(since)) {
      const key = `${c.productIds.join(',')}|${c.lat.toFixed(2)},${c.lng.toFixed(2)}|${c.radiusKm}`;
      const e = entries.get(key) ?? entries.set(key, { productIds: c.productIds, lat: c.lat, lng: c.lng, radiusKm: c.radiusKm, value: 0 }).get(key)!;
      e.value += Math.exp(-(now.getTime() - c.comparedAt.getTime()) / (7 * DAY));
    }
    // 2. popular baskets, for the products the registry knows
    for (const b of this.d.popular ?? []) {
      const ids = [...new Set((await this.d.registry.productIdsFor(this.d.sourceName, b.barcodes.map(barcodeCode))).values())];
      if (!ids.length) continue;
      for (const a of b.areas) entries.set(`popular:${b.name ?? ''}:${a.lat},${a.lng}`, { productIds: ids.sort(), lat: a.lat, lng: a.lng, radiusKm: a.radiusKm, value: 0.5 });
    }

    const ttlMs = config.PRICE_CACHE_TTL_HOURS * 3_600_000;
    const size = Math.max(1, config.PRICEIL_BATCH_SIZE);
    const jobs: FetchJob[] = [];
    const ranked = [...entries.values()].sort((a, b) => b.value - a.value);
    for (const [e, entry] of ranked.entries()) {
      const near = await this.d.stores.near(entry.lat, entry.lng, entry.radiusKm, 1000, { cityLevelMinKm: config.CITY_LEVEL_MIN_DISTANCE_KM });
      const ordered = chainDiverseOrder(near.map((s) => ({ s, missing: 0, cost: s.distanceKm }))).slice(0, config.REFRESH_STORES_PER_AREA).map((c) => c.s);
      const known = await this.d.cache.read(ordered.map((s) => s.id), entry.productIds);
      ordered.forEach((s, i) => {
        const due = entry.productIds.filter((pid) => {
          const c = known.get(s.id)?.get(pid);
          return !c || now.getTime() - c.fetchedAt.getTime() > ttlMs;
        });
        for (let k = 0; k < due.length; k += size) jobs.push({ storeId: s.id, productIds: due.slice(k, k + size), priority: 10 + e + i / 1000 });
      });
    }
    await this.d.cache.enqueue(jobs, now);
    this.lastPlan = { at: now.toISOString(), jobs: jobs.length };
    this.d.log?.info({ entries: ranked.length, jobs: jobs.length }, `price refresh planned: ${ranked.length} baskets/areas, ${jobs.length} fetch jobs queued`);
    return jobs.length;
  }

  async status() {
    return { running: this.running, lastPlan: this.lastPlan, jobs: await this.d.cache.jobCounts(), cache: await this.d.cache.count(), ...this.stats };
  }
}

function unref<T>(t: T): T {
  (t as { unref?: () => void }).unref?.();
  return t;
}
