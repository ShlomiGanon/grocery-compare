import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { areaStores } from '../compare/service';
import type { PriceCacheRepository } from '../prices/price-cache';
import type { PopularBasket } from '../prices/refresher';
import type { StoreRepository } from '../repos/stores';
import { CHAIN_IDS, type ChainAdapter, type ChainKey } from './adapters';
import { parsePromoFull, SKIP_REASONS } from './parse';
import type { PromotionRepository } from './repo';
import type { TransparencyStoresFile } from './stores';

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/** "shufersal,rami_levy" → the enabled chain keys (unknown names are reported and ignored) */
export function parseChainList(s: string, log?: Logger): ChainKey[] {
  const out: ChainKey[] = [];
  for (const k of s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (k in CHAIN_IDS) out.push(k as ChainKey);
    else log?.warn({ chain: k }, 'TRANSPARENCY_CHAINS names an unknown chain; ignored');
  }
  return [...new Set(out)];
}

/** reads data/transparency-stores.json; a missing or broken file means "no store mapped" (logged) */
export function loadTransparencyStores(path: string, log?: Logger): TransparencyStoresFile {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as TransparencyStoresFile;
    return { generated: j.generated, chains: j.chains ?? {} };
  } catch (e) {
    log?.warn({ err: e instanceof Error ? e.message.replace(/[^ -~]/g, '?') : String(e) }, 'transparency store mapping not read; no promotions are fetched');
    return { generated: '', chains: {} };
  }
}

export interface ChainRunReport {
  chainId: string;
  chain: ChainKey;
  startedAt: string;
  finishedAt: string | null;
  /** file stores wanted (inside the compared areas) */
  stores: number;
  stored: number;
  unchanged: number;
  failed: number;
  /** promotions kept / skipped per reason, over the files parsed in this run */
  kept: number;
  skipped: Record<string, number>;
  /** the whole chain failed (its file list could not be read), or every store failed */
  ok: boolean;
  error: string | null;
  /** club code → names the files gave it */
  clubLabels: Record<string, string[]>;
}

export interface IngestConfig {
  REFRESH_LOG_DAYS: number;
  REFRESH_STORES_PER_AREA: number;
  CITY_LEVEL_MIN_DISTANCE_KM: number;
}

const DAY = 86_400_000;

/**
 * The daily promotions run (docs/TRANSPARENCY_NOTES.md): for the branches inside the areas users compare (the compare log of the last
 * REFRESH_LOG_DAYS days and the popular baskets' areas, the same bounded store set a comparison considers), each enabled chain's
 * newest PromoFull per branch is downloaded, skipped when its checksum is unchanged, parsed in a stream and stored. Chains run side
 * by side, one request at a time per chain; this has nothing to do with the PriceIL request queue.
 */
export class TransparencyIngest {
  private reports = new Map<string, ChainRunReport>();
  private running: Promise<ChainRunReport[]> | null = null;

  constructor(
    private d: {
      repo: PromotionRepository;
      adapters: ChainAdapter[];
      mapping: TransparencyStoresFile;
      stores: StoreRepository;
      compareLog: Pick<PriceCacheRepository, 'comparesSince'>;
      popular?: PopularBasket[];
      config: IngestConfig;
      now?: () => Date;
      log?: Logger;
    },
  ) {}

  private now() {
    return (this.d.now ?? (() => new Date()))();
  }

  /** enabled chain ids */
  get chainIds(): string[] {
    return this.d.adapters.map((a) => a.chainId);
  }

  /** the last run's report per chain */
  lastReports(): ChainRunReport[] {
    return [...this.reports.values()];
  }

  /** the chain's last run failed as a whole: its promotions are not offered until a run succeeds */
  chainFailed(chainId: string): boolean {
    return this.reports.get(chainId)?.ok === false;
  }

  /** per enabled chain: file store id → the DB store ids it feeds, for the stores of the compared areas */
  async targets(): Promise<Map<string, Map<string, string[]>>> {
    const dbIds = await this.areaStoreIds();
    const out = new Map<string, Map<string, string[]>>();
    for (const chainId of this.chainIds) {
      const m = new Map<string, string[]>();
      for (const [fid, ids] of Object.entries(this.d.mapping.chains[chainId]?.stores ?? {})) if (ids.some((id) => dbIds.has(id))) m.set(fid, ids);
      out.set(chainId, m);
    }
    return out;
  }

  /** per enabled chain: its DB stores in the compared areas, and how many of them are mapped to a file store (fitness check C2) */
  async coverage(): Promise<Map<string, { inAreas: number; mapped: number }>> {
    const dbIds = await this.areaStoreIds();
    const chainOf = new Map((await this.d.stores.allStores()).map((s) => [s.id, s.chainId]));
    const out = new Map<string, { inAreas: number; mapped: number }>();
    for (const chainId of this.chainIds) {
      const mapped = new Set(Object.values(this.d.mapping.chains[chainId]?.stores ?? {}).flat());
      const mine = [...dbIds].filter((id) => chainOf.get(id) === chainId);
      out.set(chainId, { inAreas: mine.length, mapped: mine.filter((id) => mapped.has(id)).length });
    }
    return out;
  }

  /** the DB stores of the enabled chains inside the compared areas (the compare log and the popular baskets' areas) */
  private async areaStoreIds(): Promise<Set<string>> {
    const { config } = this.d;
    const since = new Date(this.now().getTime() - config.REFRESH_LOG_DAYS * DAY);
    const areas = new Map<string, { lat: number; lng: number; radiusKm: number }>();
    for (const c of await this.d.compareLog.comparesSince(since)) areas.set(`${c.lat.toFixed(2)},${c.lng.toFixed(2)}|${c.radiusKm}`, c);
    for (const b of this.d.popular ?? []) for (const a of b.areas) areas.set(`${a.lat.toFixed(2)},${a.lng.toFixed(2)}|${a.radiusKm}`, a);

    const wanted = new Set(this.chainIds);
    const dbIds = new Set<string>();
    for (const a of areas.values()) {
      const near = await this.d.stores.near(a.lat, a.lng, a.radiusKm, 1000, { cityLevelMinKm: config.CITY_LEVEL_MIN_DISTANCE_KM });
      for (const s of areaStores(near, config.REFRESH_STORES_PER_AREA)) if (wanted.has(s.chainId)) dbIds.add(s.id);
    }
    return dbIds;
  }

  /** one run over every enabled chain (a run already in progress is joined, not repeated) */
  run(): Promise<ChainRunReport[]> {
    this.running ??= (async () => {
      try {
        const targets = await this.targets();
        return await Promise.all(this.d.adapters.map((a) => this.runChain(a, targets.get(a.chainId) ?? new Map())));
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runChain(adapter: ChainAdapter, stores: Map<string, string[]>): Promise<ChainRunReport> {
    const log = this.d.log;
    const r: ChainRunReport = {
      chainId: adapter.chainId,
      chain: adapter.key,
      startedAt: this.now().toISOString(),
      finishedAt: null,
      stores: stores.size,
      stored: 0,
      unchanged: 0,
      failed: 0,
      kept: 0,
      skipped: Object.fromEntries(SKIP_REASONS.map((k) => [k, 0])),
      ok: true,
      error: null,
      clubLabels: {},
    };
    this.reports.set(adapter.chainId, r);
    if (!stores.size) {
      r.finishedAt = this.now().toISOString();
      return r;
    }
    let files;
    try {
      files = await adapter.listFiles('PromoFull', [...stores.keys()]);
    } catch (e) {
      r.ok = false;
      r.error = e instanceof Error ? e.message : String(e);
      r.failed = stores.size;
      r.finishedAt = this.now().toISOString();
      log?.warn({ chain: adapter.key, err: r.error }, 'transparency: file list failed; the chain keeps regular prices for this run');
      return r;
    }
    const byStore = new Map(files.map((f) => [f.fileStoreId!, f]));
    for (const [fid, storeIds] of stores) {
      const file = byStore.get(fid);
      const fetchedAt = this.now();
      if (!file) {
        r.failed++;
        await this.d.repo.recordFailure({ chainId: adapter.chainId, fileStoreId: fid, storeIds, fileName: '', fetchedAt }, 'no PromoFull published for this store');
        continue;
      }
      try {
        const bytes = await adapter.download(file);
        const hash = createHash('sha256').update(bytes).digest('hex');
        const previous = await Promise.all(storeIds.map((id) => this.d.repo.lastHash(adapter.chainId, id)));
        if (previous.every((h) => h === hash)) {
          await this.d.repo.markUnchanged(adapter.chainId, storeIds, fetchedAt);
          r.unchanged++;
          continue;
        }
        const parsed = await parsePromoFull(bytes, fetchedAt);
        await this.d.repo.replaceStoreFile({ chainId: adapter.chainId, fileStoreId: fid, storeIds, fileName: file.name, publishedAt: file.publishedAt, fetchedAt, hash }, parsed.promotions, parsed.stats);
        r.stored++;
        r.kept += parsed.stats.kept ?? 0;
        for (const k of SKIP_REASONS) r.skipped[k] += parsed.stats[`skipped_${k}`] ?? 0;
        for (const [code, labels] of Object.entries(parsed.clubLabels)) for (const l of labels) if (!(r.clubLabels[code] ??= []).includes(l)) r.clubLabels[code].push(l);
      } catch (e) {
        r.failed++;
        const err = e instanceof Error ? e.message : String(e);
        log?.warn({ chain: adapter.key, store: fid, err }, 'transparency: store file failed; its previous promotions age out after the limit');
        await this.d.repo.recordFailure({ chainId: adapter.chainId, fileStoreId: fid, storeIds, fileName: file.name, fetchedAt }, err);
      }
    }
    r.ok = r.failed < stores.size;
    if (!r.ok) r.error = 'every store file failed';
    r.finishedAt = this.now().toISOString();
    log?.info(
      { chain: adapter.key, stores: r.stores, stored: r.stored, unchanged: r.unchanged, failed: r.failed, kept: r.kept, skipped: r.skipped },
      `transparency: ${adapter.key} ${r.stored} stored, ${r.unchanged} unchanged, ${r.failed} failed of ${r.stores} stores; ${r.kept} promotions kept`,
    );
    return r;
  }
}

/** "06:30" → minutes after midnight */
const minutesOf = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : 6 * 60 + 30;
};

/** Israel calendar date and minutes after midnight */
export function israelClock(d: Date): { date: string; minutes: number } {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(d)
    .reduce<Record<string, string>>((o, x) => ((o[x.type] = x.value), o), {});
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * Runs the ingest once a day after TRANSPARENCY_RUN_AT (Israel time; the chains publish PromoFull between 00:10 and 06:00), on the
 * API's own timer like the backup: it checks every 10 minutes, and the day of the last completed run is kept in the database, so a
 * restart or a machine that was asleep catches up at once instead of waiting a day, and never runs twice on one day. A run in which a
 * chain failed (its portal did not answer) is repeated for the day after an hour, until every chain has succeeded.
 */
export class TransparencyScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private lastAttempt = 0;
  lastRunDay: string | null = null;

  constructor(
    private ingest: Pick<TransparencyIngest, 'run'>,
    private o: {
      runAt: string;
      /** a run with a failed chain is tried again after this long (default 1 h) */
      retryAfterMs?: number;
      state: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
      now?: () => Date;
      checkEveryMs?: number;
      log?: Logger;
    },
  ) {}

  /** one check: runs when it is past the run time and today has not had a run; returns whether it ran */
  async tick(): Promise<boolean> {
    if (this.busy) return false;
    const now = (this.o.now ?? (() => new Date()))();
    const { date, minutes } = israelClock(now);
    this.lastRunDay ??= await this.o.state.get('transparency_last_run_day');
    if (minutes < minutesOf(this.o.runAt) || this.lastRunDay === date) return false;
    if (now.getTime() - this.lastAttempt < (this.o.retryAfterMs ?? 3_600_000)) return false;
    this.busy = true;
    this.lastAttempt = now.getTime();
    try {
      const reports = await this.ingest.run();
      if (reports.every((r) => r.ok)) {
        this.lastRunDay = date;
        await this.o.state.set('transparency_last_run_day', date);
      }
      return true;
    } catch (e) {
      this.o.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'transparency run failed; retried at the next check');
      return false;
    } finally {
      this.busy = false;
    }
  }

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.o.checkEveryMs ?? 10 * 60_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
