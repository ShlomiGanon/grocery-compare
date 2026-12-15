/**
 * Fitness check for the chains' price files (docs/PHASE11_LAYER1_DESIGN.md, section 6; thresholds approved 2026-12-06).
 * Pure functions: the ingestion job gathers the inputs, these decide, and the job records the results and acts on them.
 */
import type { ParseSummary } from './price-record';
import type { PriceSource } from '../../db/drizzle/prices';

export type CheckId = 'F1' | 'F2' | 'F3' | 'S1' | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6';
export type CheckLevel = 'file' | 'store' | 'chain';
/** What a failure does. */
export type FailAction = 'reject-file' | 'store-priceil' | 'chain-priceil' | 'warn' | 'agreement-gate';

export interface CheckResult {
  check: CheckId;
  level: CheckLevel;
  /** measured value (a share 0..1, hours or a ratio); null when not measured */
  value: number | null;
  /** the threshold as text, for /v1/status and fitness_results */
  threshold: string;
  passed: boolean;
  action: FailAction;
  /** false when there was not enough data to measure; the check then passes and says so */
  evaluated: boolean;
}

export const DEFAULT_THRESHOLDS = {
  F1: { minValidShare: 0.99 },
  F2: { minItemsVsPrevious: 0.6 },
  F3: { maxJumpShare: 0.02, factor: 2 },
  S1: { maxAgeHours: 36 },
  C1: { minFreshShare: 0.9 },
  C2: { minMappedShare: 0.9 },
  C3: { minBasketOverlap: 0.75 },
  C4: { minRatio: 0.7, maxRatio: 1.4, minSharedBarcodes: 30 },
  C5: { minPromoShare: 0.9 },
  C6: { maxMedianDiff: 0.02, within: 0.05, minWithinShare: 0.8, minPairs: 30 },
  /** consecutive green passes before a chain returns to (or first switches to) files */
  returnAfterPasses: 2,
} as const;
export type Thresholds = typeof DEFAULT_THRESHOLDS;

const pct = (x: number) => `${Math.round(x * 1000) / 10} %`;
const share = (n: number, d: number) => (d > 0 ? n / d : 0);
export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const result = (r: Omit<CheckResult, 'evaluated'> & { evaluated?: boolean }): CheckResult => ({ evaluated: true, ...r });

// ---------- file level ----------

export interface FileCheckInput {
  summary: ParseSummary;
  /** barcode → price of this file's valid items */
  prices: ReadonlyMap<string, number>;
  /** the store's previously applied full file, if any */
  previous?: { items: number; prices: ReadonlyMap<string, number> };
}

export function fileChecks(input: FileCheckInput, t: Thresholds = DEFAULT_THRESHOLDS): CheckResult[] {
  const { summary, prices, previous } = input;
  const validShare = share(summary.valid, summary.items);
  const out: CheckResult[] = [
    result({ check: 'F1', level: 'file', value: validShare, threshold: `≥ ${pct(t.F1.minValidShare)}`, passed: summary.items > 0 && validShare >= t.F1.minValidShare, action: 'reject-file' }),
  ];
  if (!previous) {
    out.push(result({ check: 'F2', level: 'file', value: null, threshold: `≥ ${pct(t.F2.minItemsVsPrevious)}`, passed: true, action: 'reject-file', evaluated: false }));
    out.push(result({ check: 'F3', level: 'file', value: null, threshold: `≤ ${pct(t.F3.maxJumpShare)}`, passed: true, action: 'reject-file', evaluated: false }));
    return out;
  }
  const sizeRatio = share(summary.valid, previous.items);
  out.push(result({ check: 'F2', level: 'file', value: sizeRatio, threshold: `≥ ${pct(t.F2.minItemsVsPrevious)}`, passed: sizeRatio >= t.F2.minItemsVsPrevious, action: 'reject-file' }));
  let common = 0;
  let jumps = 0;
  for (const [code, p] of prices) {
    const old = previous.prices.get(code);
    if (old === undefined || old <= 0) continue;
    common++;
    if (p >= old * t.F3.factor || p <= old / t.F3.factor) jumps++;
  }
  const jumpShare = share(jumps, common);
  out.push(result({ check: 'F3', level: 'file', value: jumpShare, threshold: `≤ ${pct(t.F3.maxJumpShare)}`, passed: jumpShare <= t.F3.maxJumpShare, action: 'reject-file', evaluated: common > 0 }));
  return out;
}

// ---------- store level ----------

export function storeAgeCheck(newestPublishedAt: Date | null, now: Date, t: Thresholds = DEFAULT_THRESHOLDS): CheckResult {
  const hours = newestPublishedAt ? (now.getTime() - newestPublishedAt.getTime()) / 3_600_000 : null;
  return result({ check: 'S1', level: 'store', value: hours, threshold: `≤ ${t.S1.maxAgeHours} h`, passed: hours !== null && hours <= t.S1.maxAgeHours, action: 'store-priceil' });
}

// ---------- chain level ----------

/** Share of the eval baskets' barcodes present in a store's file (C3 input). */
export function basketOverlap(storeBarcodes: ReadonlySet<string>, evalBarcodes: Iterable<string>): number {
  let n = 0;
  let hit = 0;
  for (const b of new Set(evalBarcodes)) {
    n++;
    if (storeBarcodes.has(b)) hit++;
  }
  return share(hit, n);
}

/**
 * C4 input: the median, over barcodes the chain shares with at least one other adapter chain in the area, of
 * (chain's price / median of the other chains' prices). Null when fewer barcodes are shared than the threshold needs.
 */
export function crossChainRatio(chain: ReadonlyMap<string, number>, others: readonly ReadonlyMap<string, number>[], t: Thresholds = DEFAULT_THRESHOLDS): number | null {
  const ratios: number[] = [];
  for (const [code, p] of chain) {
    const theirs = others.map((o) => o.get(code)).filter((x): x is number => x !== undefined && x > 0);
    const ref = median(theirs);
    if (ref !== null) ratios.push(p / ref);
  }
  return ratios.length >= t.C4.minSharedBarcodes ? median(ratios) : null;
}

export interface ChainCheckInput {
  /** target stores of the chain in this pass, and how many have a fresh applied or unchanged file */
  targets: number;
  fresh: number;
  /** the chain's DB stores in compared areas, and how many are mapped to a file store */
  storesInAreas: number;
  mapped: number;
  /** C3: overlap at the chain's median target store */
  basketOverlap: number;
  /** C4: from crossChainRatio, null when not enough shared barcodes */
  crossChainRatio: number | null;
  /** target stores with a current promotions file */
  promoCurrent: number;
}

export function chainChecks(i: ChainCheckInput, t: Thresholds = DEFAULT_THRESHOLDS): CheckResult[] {
  const fresh = share(i.fresh, i.targets);
  const mapped = share(i.mapped, i.storesInAreas);
  const promo = share(i.promoCurrent, i.targets);
  const r = i.crossChainRatio;
  return [
    result({ check: 'C1', level: 'chain', value: fresh, threshold: `≥ ${pct(t.C1.minFreshShare)}`, passed: i.targets > 0 && fresh >= t.C1.minFreshShare, action: 'chain-priceil' }),
    result({ check: 'C2', level: 'chain', value: mapped, threshold: `≥ ${pct(t.C2.minMappedShare)}`, passed: i.storesInAreas > 0 && mapped >= t.C2.minMappedShare, action: 'chain-priceil' }),
    result({ check: 'C3', level: 'chain', value: i.basketOverlap, threshold: `≥ ${pct(t.C3.minBasketOverlap)}`, passed: i.basketOverlap >= t.C3.minBasketOverlap, action: 'chain-priceil' }),
    result({ check: 'C4', level: 'chain', value: r, threshold: `${t.C4.minRatio}–${t.C4.maxRatio}`, passed: r === null || (r >= t.C4.minRatio && r <= t.C4.maxRatio), action: 'chain-priceil', evaluated: r !== null }),
    result({ check: 'C5', level: 'chain', value: promo, threshold: `≥ ${pct(t.C5.minPromoShare)}`, passed: i.targets > 0 && promo >= t.C5.minPromoShare, action: 'warn' }),
  ];
}

// ---------- agreement with PriceIL (C6, run only on the owner's word) ----------

export interface AgreementPair {
  file: number;
  priceil: number;
}

export function agreementCheck(pairs: readonly AgreementPair[], t: Thresholds = DEFAULT_THRESHOLDS): CheckResult & { median: number | null; withinShare: number } {
  const diffs = pairs.filter((p) => p.priceil > 0).map((p) => Math.abs(p.file - p.priceil) / p.priceil);
  const med = median(diffs);
  const withinShare = share(diffs.filter((d) => d <= t.C6.within + 1e-9).length, diffs.length);
  const enough = diffs.length >= t.C6.minPairs;
  return {
    ...result({
      check: 'C6',
      level: 'chain',
      value: med,
      threshold: `median ≤ ${pct(t.C6.maxMedianDiff)}, ≥ ${pct(t.C6.minWithinShare)} within ${pct(t.C6.within)}, ≥ ${t.C6.minPairs} pairs`,
      passed: enough && med !== null && med <= t.C6.maxMedianDiff + 1e-9 && withinShare >= t.C6.minWithinShare,
      action: 'agreement-gate',
    }),
    median: med,
    withinShare,
  };
}

// ---------- the chain's source, with hysteresis ----------

export interface ChainSourceState {
  servedFrom: PriceSource;
  reason: string | null;
  passStreak: number;
  agreementPassedAt: string | null;
  pinned: boolean;
}

/**
 * The owner's pin (`pnpm prices:pin`, design note Layer 3 section 8): `priceil` takes the chain back to PriceIL and keeps it there
 * whatever the checks say; `auto` hands it back to the checks, which decide at the next pass (files only after C6, as before).
 * Pinning to files is not offered: a chain reaches files only through C6 and the owner.
 */
export function pinChainSource(state: ChainSourceState, to: 'priceil' | 'auto'): ChainSourceState {
  if (to === 'priceil') return { ...state, servedFrom: 'priceil', reason: 'pinned', pinned: true };
  return { ...state, pinned: false, reason: state.pinned ? 'unpinned: the next pass decides' : state.reason };
}

/**
 * Next source for a chain after a pass. Falls back to PriceIL on the first failing chain check (C1–C4); goes to files only after
 * C6 has passed once and after `returnAfterPasses` consecutive green passes. A pinned chain keeps its source.
 */
export function nextChainSource(state: ChainSourceState, chain: readonly CheckResult[], t: Thresholds = DEFAULT_THRESHOLDS): ChainSourceState {
  const failing = chain.filter((c) => !c.passed && c.action === 'chain-priceil').map((c) => c.check);
  const streak = failing.length ? 0 : state.passStreak + 1;
  if (state.pinned) return { ...state, passStreak: streak };
  if (failing.length) return { ...state, servedFrom: 'priceil', reason: failing.join(','), passStreak: 0 };
  if (!state.agreementPassedAt) return { ...state, servedFrom: 'priceil', reason: 'agreement-pending', passStreak: streak };
  if (state.servedFrom === 'files') return { ...state, reason: null, passStreak: streak };
  return streak >= t.returnAfterPasses
    ? { ...state, servedFrom: 'files', reason: null, passStreak: streak }
    : { ...state, reason: `waiting (${streak}/${t.returnAfterPasses} green passes)`, passStreak: streak };
}
