import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ChainAdapter, RemoteFile } from '../../transparency/adapters';
import { basketOverlap, chainChecks, crossChainRatio, DEFAULT_THRESHOLDS, fileChecks, nextChainSource, storeAgeCheck, type CheckResult, type Thresholds } from './fitness';
import { parsePrices } from './parse-prices';
import { isIssue, summarize, type ParsedItem, type PriceRecord } from './price-record';
import { RETENTION, type FileMeta, type PriceFileRepository } from './repo';

/**
 * The price-file passes of Phase 11, Layer 1 (docs/PHASE11_LAYER1_DESIGN.md, sections 4 to 6):
 *
 * - **daily full pass**: per chain, the newest PriceFull of every target branch (the bounded set of branches in compared areas that
 *   the Phase 10 promotions use), skipped when its hash is unchanged, else parsed and checked (F1-F3) and applied or rejected; then
 *   the store age check (S1), the chain checks (C1-C5, after every chain, since C4 compares the chains), the chain's source with
 *   hysteresis, and the orphan cleanup;
 * - **hourly delta pass** for the chains that publish Price files (Rami Levy, Victory): every Price file after each branch's
 *   watermark, in published order, each in its own transaction; a newer PriceFull replaces the deltas before it; a failed or rejected
 *   delta leaves a gap that only the next full file closes.
 *
 * Chains run side by side, one request at a time within a chain. Nothing here talks to PriceIL, and the compare path does not read
 * these tables yet (PRICE_FILES_MODE stays off or shadow; the agreement check C6 and the switch are the owner's).
 */

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/** per chain: the chain's file store id → the DB store ids it feeds (TransparencyIngest.targets) */
export type Targets = Map<string, Map<string, string[]>>;

export interface PassReport {
  chainId: string;
  mode: 'full' | 'delta';
  runId: number;
  /** branches (file stores) in the pass */
  targets: number;
  applied: number;
  unchanged: number;
  rejected: number;
  failed: number;
  /** delta pass: branches whose deltas wait for the next full file */
  gaps: number;
  /** the chain's file list could not be read */
  error: string | null;
  /** full pass: the chain checks and the chain's source after them */
  chain?: { checks: CheckResult[]; servedFrom: 'files' | 'priceil'; reason: string | null };
}

export interface PriceFileIngestDeps {
  repo: PriceFileRepository;
  adapters: ChainAdapter[];
  targets: () => Promise<Targets>;
  /** C2: the chain's DB stores in compared areas, and how many of them are mapped to a file store (default: all mapped) */
  coverage?: (chainId: string) => Promise<{ inAreas: number; mapped: number }>;
  /** C3: the eval baskets' barcodes (data/eval-baskets.json) */
  evalBarcodes?: readonly string[];
  thresholds?: Thresholds;
  now?: () => Date;
  log?: Logger;
  /**
   * after every pass, with the chains whose files were applied (Layer 2: the registry learns their new items). Runs inside the
   * pass's exclusive section; a failure is logged and does not fail the pass.
   */
  afterPass?: (chainIds: string[]) => void;
}

/** the eval baskets' barcodes (data/eval-baskets.json) for fitness check C3; a missing or broken file gives none (logged), so C3 fails safe */
export function loadEvalBarcodes(path: string, log?: Logger): string[] {
  try {
    const baskets = JSON.parse(readFileSync(path, 'utf8')) as Array<{ items?: Array<{ barcode?: string }> }>;
    return [...new Set(baskets.flatMap((b) => (b.items ?? []).map((i) => i.barcode ?? '')).filter(Boolean))];
  } catch (e) {
    log?.warn({ err: e instanceof Error ? e.message.replace(/[^ -~]/g, '?') : String(e) }, 'price files: eval baskets not read; check C3 keeps every chain on PriceIL');
    return [];
  }
}

const H = 3_600_000;
const hashOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const meta = (f: RemoteFile, bytes: Uint8Array, hash: string): FileMeta => ({ chainId: f.chainId, fileStoreId: f.fileStoreId, kind: f.kind as 'PriceFull' | 'Price', fileName: f.name, publishedAt: f.publishedAt, hash, bytes: bytes.length });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const maxIso = (...xs: Array<string | null | undefined>) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;

async function readAll(bytes: Uint8Array, adapter: ChainAdapter) {
  const parsed: ParsedItem[] = [];
  for await (const p of parsePrices(bytes, adapter)) parsed.push(p);
  const records = parsed.filter((p): p is PriceRecord => !isIssue(p));
  return { records, summary: summarize(parsed), prices: new Map(records.map((r) => [r.barcode, r.price])) };
}

export class PriceFileIngest {
  private running: Promise<PassReport[]> | null = null;
  constructor(private d: PriceFileIngestDeps) {}

  private now() {
    return (this.d.now ?? (() => new Date()))();
  }
  private get t() {
    return this.d.thresholds ?? DEFAULT_THRESHOLDS;
  }

  /** the daily full pass over every chain, then the chain checks and the cleanup (a pass in progress is joined, not repeated) */
  runFull(): Promise<PassReport[]> {
    return (this.running ??= this.exclusive(async () => {
      const targets = await this.d.targets();
      const reports = await Promise.all(this.d.adapters.map((a) => this.fullChain(a, targets.get(a.chainId) ?? new Map())));
      await this.chainLevel(reports, targets);
      const keep = new Set([...[...targets.values()].flatMap((m) => [...m.values()].flat()), ...this.d.repo.storesWithFullSince(new Date(this.now().getTime() - RETENTION.unmappedStoreDays * 24 * H))]);
      const removed = this.d.repo.cleanup(this.now(), [...keep]);
      this.d.log?.info({ removed }, 'price files: cleanup');
      this.after(reports);
      return reports;
    }));
  }

  /** the hourly delta pass for the chains that publish Price files */
  runDeltas(): Promise<PassReport[]> {
    return (this.running ??= this.exclusive(async () => {
      const targets = await this.d.targets();
      const hourly = this.d.adapters.filter((a) => a.capabilities.priceDeltas === 'hourly');
      const reports = await Promise.all(hourly.map((a) => this.deltaChain(a, targets.get(a.chainId) ?? new Map())));
      this.after(reports);
      return reports;
    }));
  }

  private after(reports: PassReport[]) {
    const applied = reports.filter((r) => r.applied > 0).map((r) => r.chainId);
    if (!applied.length || !this.d.afterPass) return;
    try {
      this.d.afterPass(applied);
    } catch (e) {
      this.d.log?.warn({ err: errText(e) }, 'price files: the after-pass step failed; the pass itself is kept');
    }
  }

  private async exclusive(fn: () => Promise<PassReport[]>) {
    try {
      return await fn();
    } finally {
      this.running = null;
    }
  }

  // ---------- the full pass ----------

  private async fullChain(adapter: ChainAdapter, stores: Map<string, string[]>): Promise<PassReport> {
    const { repo } = this.d;
    const runId = repo.startRun(adapter.chainId, 'full', this.now());
    const r: PassReport = { chainId: adapter.chainId, mode: 'full', runId, targets: stores.size, applied: 0, unchanged: 0, rejected: 0, failed: 0, gaps: 0, error: null };
    let files: RemoteFile[] = [];
    try {
      if (stores.size) files = await adapter.listFiles('PriceFull', [...stores.keys()]);
    } catch (e) {
      r.error = errText(e);
      r.failed = stores.size;
      this.d.log?.warn({ chain: adapter.key, err: r.error }, 'price files: file list failed; the chain stays on its current source');
    }
    if (!r.error) {
      const byStore = new Map(files.map((f) => [f.fileStoreId!, f]));
      for (const [fid, storeIds] of stores) {
        const file = byStore.get(fid);
        if (!file) {
          r.failed++;
          continue;
        }
        const outcome = await this.applyFullFile(adapter, runId, file, storeIds);
        r[outcome]++;
      }
    }
    this.storeLevel(adapter.chainId, runId, [...stores.values()].flat());
    repo.finishRun(runId, !r.error && r.failed + r.rejected < Math.max(1, stores.size), { targets: r.targets, applied: r.applied, unchanged: r.unchanged, rejected: r.rejected, failed: r.failed }, this.now());
    this.d.log?.info({ chain: adapter.key, ...r }, `price files: ${adapter.key} full pass ${r.applied} applied, ${r.unchanged} unchanged, ${r.rejected} rejected, ${r.failed} failed of ${r.targets}`);
    return r;
  }

  /** one branch's full file: download, hash skip, parse, F1-F3, then apply or reject; never throws */
  private async applyFullFile(adapter: ChainAdapter, runId: number, file: RemoteFile, storeIds: string[]): Promise<'applied' | 'unchanged' | 'rejected' | 'failed'> {
    const { repo } = this.d;
    let m: FileMeta | null = null;
    try {
      const bytes = await adapter.download(file);
      m = meta(file, bytes, hashOf(bytes));
      if (repo.isUnchanged(storeIds, m.hash)) {
        repo.recordFile(runId, m, 'unchanged', this.now());
        return 'unchanged';
      }
      const { records, summary, prices } = await readAll(bytes, adapter);
      const prevState = repo.stateOf(storeIds.slice(0, 1)).get(storeIds[0]);
      const checks = fileChecks({ summary, prices, previous: prevState ? repo.currentPrices(storeIds[0]) : undefined }, this.t);
      repo.recordFitness(runId, adapter.chainId, storeIds[0], checks, this.now());
      const failing = checks.filter((c) => !c.passed).map((c) => c.check);
      const stats = { items: summary.items, valid: summary.valid, invalid: summary.invalid, internal: summary.internal };
      if (failing.length) {
        // the stores keep their last good rows while they are within the age limit (S1)
        repo.recordFile(runId, m, 'rejected', this.now(), failing.join(','), stats);
        this.d.log?.warn({ chain: adapter.key, file: file.name, failing }, 'price files: file rejected by the fitness check');
        return 'rejected';
      }
      const started = Date.now();
      repo.applyFull(runId, m, storeIds, records, this.now(), stats);
      this.d.log?.info({ chain: adapter.key, file: file.name, rows: records.length * storeIds.length, ms: Date.now() - started }, 'price files: full file applied');
      return 'applied';
    } catch (e) {
      const err = errText(e);
      this.d.log?.warn({ chain: adapter.key, file: file.name, err }, 'price files: full file failed; the stores keep their last good rows');
      if (m) repo.recordFile(runId, m, 'failed', this.now(), err);
      return 'failed';
    }
  }

  /** S1 per target store: within the age limit its rows are served from files, else from PriceIL */
  private storeLevel(chainId: string, runId: number, storeIds: string[]) {
    const { repo } = this.d;
    const now = this.now();
    for (const [storeId, s] of repo.stateOf(storeIds)) {
      const newest = maxIso(s.fullPublishedAt, s.deltaPublishedAt);
      const check = storeAgeCheck(newest ? new Date(newest) : null, now, this.t);
      repo.recordFitness(runId, chainId, storeId, [check], now);
      repo.setServedFrom([storeId], check.passed ? 'files' : 'priceil', check.passed ? null : 'S1');
    }
  }

  /** C1-C5 per chain (after every chain's pass: C4 compares them), then the chain's source with hysteresis */
  private async chainLevel(reports: PassReport[], targets: Targets) {
    const { repo } = this.d;
    const now = this.now();
    // each chain's reference store: the target store at the median basket overlap (C3), whose prices also feed C4
    const refs = new Map<string, { overlap: number; prices: Map<string, number> }>();
    for (const r of reports) {
      const ids = [...new Set([...(targets.get(r.chainId)?.values() ?? [])].flat())].filter((id) => repo.stateOf([id]).has(id));
      const measured = ids.map((id) => {
        const prices = repo.pricesOf(id);
        return { overlap: basketOverlap(new Set(prices.keys()), this.d.evalBarcodes ?? []), prices };
      });
      measured.sort((a, b) => a.overlap - b.overlap);
      const med = measured[(measured.length - 1) >> 1];
      if (med) refs.set(r.chainId, med);
    }
    for (const r of reports) {
      const ids = [...new Set([...(targets.get(r.chainId)?.values() ?? [])].flat())];
      const cov = (await this.d.coverage?.(r.chainId)) ?? { inAreas: ids.length, mapped: ids.length };
      const others = [...refs].filter(([c]) => c !== r.chainId).map(([, v]) => v.prices);
      const ref = refs.get(r.chainId);
      const checks = chainChecks(
        {
          targets: r.targets,
          fresh: r.applied + r.unchanged,
          storesInAreas: cov.inAreas,
          mapped: cov.mapped,
          // no eval baskets or no store with a file: 0, so the chain stays on PriceIL
          basketOverlap: ref?.overlap ?? 0,
          crossChainRatio: ref ? crossChainRatio(ref.prices, others, this.t) : null,
          promoCurrent: repo.promoCurrent(r.chainId, ids, new Date(now.getTime() - this.t.S1.maxAgeHours * H)),
        },
        this.t,
      );
      repo.recordFitness(r.runId, r.chainId, null, checks, now);
      const prev = repo.chainSourceOf(r.chainId);
      const next = nextChainSource(prev, checks, this.t);
      repo.setChainSource(r.chainId, next, now);
      if (next.servedFrom !== prev.servedFrom || next.reason !== prev.reason)
        this.d.log?.info({ chainId: r.chainId, from: prev.servedFrom, to: next.servedFrom, reason: next.reason }, 'price files: chain source decision');
      r.chain = { checks, servedFrom: next.servedFrom, reason: next.reason };
    }
  }

  // ---------- the delta pass ----------

  private async deltaChain(adapter: ChainAdapter, stores: Map<string, string[]>): Promise<PassReport> {
    const { repo } = this.d;
    const runId = repo.startRun(adapter.chainId, 'delta', this.now());
    const r: PassReport = { chainId: adapter.chainId, mode: 'delta', runId, targets: stores.size, applied: 0, unchanged: 0, rejected: 0, failed: 0, gaps: 0, error: null };
    // only branches whose stores hold a full file and have no gap; the watermark is their newest applied file
    const plan = new Map<string, { storeIds: string[]; watermark: Date }>();
    for (const [fid, storeIds] of stores) {
      const states = [...repo.stateOf(storeIds).values()];
      if (states.length !== storeIds.length) continue;
      if (states.some((s) => s.deltaGapSince)) {
        r.gaps++;
        continue;
      }
      plan.set(fid, { storeIds, watermark: new Date(maxIso(...states.flatMap((s) => [s.fullPublishedAt, s.deltaPublishedAt]))!) });
    }
    if (plan.size) {
      try {
        const since = new Date(Math.min(...[...plan.values()].map((p) => p.watermark.getTime())));
        const fulls = await adapter.listFiles('PriceFull', [...plan.keys()]);
        const deltas = await adapter.listFiles('Price', [...plan.keys()], { since });
        for (const [fid, p] of plan) {
          let watermark = p.watermark;
          // a newer full file is applied instead of the deltas before it
          const full = fulls.find((f) => f.fileStoreId === fid && f.publishedAt > watermark);
          if (full) {
            const outcome = await this.applyFullFile(adapter, runId, full, p.storeIds);
            r[outcome]++;
            if (outcome !== 'applied' && outcome !== 'unchanged') continue;
            watermark = full.publishedAt;
          }
          for (const f of deltas.filter((x) => x.fileStoreId === fid && x.publishedAt > watermark)) {
            const ok = await this.applyDeltaFile(adapter, runId, f, p.storeIds);
            if (ok === 'applied') r.applied++;
            else {
              r[ok]++;
              r.gaps++;
              repo.markGap(p.storeIds, f.publishedAt);
              break; // later deltas wait: applied out of order they could leave an older price on top
            }
          }
        }
      } catch (e) {
        r.error = errText(e);
        this.d.log?.warn({ chain: adapter.key, err: r.error }, 'price files: delta list failed; tried again next hour');
      }
    }
    repo.finishRun(runId, !r.error, { targets: r.targets, applied: r.applied, rejected: r.rejected, failed: r.failed, gaps: r.gaps }, this.now());
    return r;
  }

  private async applyDeltaFile(adapter: ChainAdapter, runId: number, file: RemoteFile, storeIds: string[]): Promise<'applied' | 'rejected' | 'failed'> {
    const { repo } = this.d;
    let m: FileMeta | null = null;
    try {
      const bytes = await adapter.download(file);
      m = meta(file, bytes, hashOf(bytes));
      const { records, summary } = await readAll(bytes, adapter);
      // a delta lists only changed items: only the parse rate (F1) applies to it
      const [f1] = fileChecks({ summary, prices: new Map() }, this.t);
      const stats = { items: summary.items, valid: summary.valid, invalid: summary.invalid, internal: summary.internal };
      if (!f1.passed && summary.items > 0) {
        repo.recordFitness(runId, adapter.chainId, storeIds[0], [f1], this.now());
        repo.recordFile(runId, m, 'rejected', this.now(), 'F1', stats);
        return 'rejected';
      }
      repo.applyDelta(runId, m, storeIds, records, this.now(), stats);
      return 'applied';
    } catch (e) {
      const err = errText(e);
      this.d.log?.warn({ chain: adapter.key, file: file.name, err }, 'price files: delta failed; later deltas wait for the next full file');
      if (m) repo.recordFile(runId, m, 'failed', this.now(), err);
      return 'failed';
    }
  }
}
