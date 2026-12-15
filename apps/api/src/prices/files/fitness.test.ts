import { describe, expect, it } from 'vitest';
import {
  agreementCheck,
  basketOverlap,
  chainChecks,
  crossChainRatio,
  DEFAULT_THRESHOLDS as T,
  fileChecks,
  median,
  nextChainSource,
  pinChainSource,
  storeAgeCheck,
  type ChainCheckInput,
  type ChainSourceState,
  type CheckResult,
} from './fitness';
import type { ParseSummary } from './price-record';

const summary = (items: number, valid: number): ParseSummary => ({ items, valid, invalid: items - valid, internal: 0, weighted: 0, issues: { code: items - valid, price: 0, name: 0 } });
const prices = (n: number, price = 10) => new Map(Array.from({ length: n }, (_, i) => [`729${String(i).padStart(10, '0')}`, price]));
const pick = (rs: CheckResult[], id: string) => rs.find((r) => r.check === id)!;

describe('file checks', () => {
  it('F1 passes at exactly 99 % valid items and fails just under', () => {
    expect(pick(fileChecks({ summary: summary(100, 99), prices: prices(99) }), 'F1').passed).toBe(true);
    expect(pick(fileChecks({ summary: summary(1000, 989), prices: prices(989) }), 'F1').passed).toBe(false);
    expect(pick(fileChecks({ summary: summary(0, 0), prices: new Map() }), 'F1')).toMatchObject({ passed: false, action: 'reject-file' });
  });

  it('F2 and F3 are not evaluated without a previous file', () => {
    const rs = fileChecks({ summary: summary(10, 10), prices: prices(10) });
    expect(pick(rs, 'F2')).toMatchObject({ passed: true, evaluated: false, value: null });
    expect(pick(rs, 'F3')).toMatchObject({ passed: true, evaluated: false });
  });

  it('F2 passes at 60 % of the previous size and fails just under', () => {
    const prev = { items: 100, prices: prices(100) };
    expect(pick(fileChecks({ summary: summary(60, 60), prices: prices(60), previous: prev }), 'F2')).toMatchObject({ passed: true, value: 0.6 });
    expect(pick(fileChecks({ summary: summary(59, 59), prices: prices(59), previous: prev }), 'F2').passed).toBe(false);
  });

  it('F3 counts prices that doubled or halved; 2 % passes, 3 % fails', () => {
    const prev = { items: 100, prices: prices(100, 10) };
    const now = (jumps: number) => {
      const m = prices(100, 10.5);
      [...m.keys()].slice(0, jumps).forEach((k, i) => m.set(k, i % 2 ? 5 : 20)); // exactly ÷2 or ×2
      return m;
    };
    expect(pick(fileChecks({ summary: summary(100, 100), prices: now(2), previous: prev }), 'F3')).toMatchObject({ passed: true, value: 0.02 });
    expect(pick(fileChecks({ summary: summary(100, 100), prices: now(3), previous: prev }), 'F3').passed).toBe(false);
  });
});

describe('store age (S1)', () => {
  const now = new Date('2026-12-07T06:00:00Z');
  it('passes at 36 h and fails after', () => {
    expect(storeAgeCheck(new Date('2026-12-05T18:00:00Z'), now)).toMatchObject({ passed: true, value: 36, action: 'store-priceil' });
    expect(storeAgeCheck(new Date('2026-12-05T17:59:00Z'), now).passed).toBe(false);
    expect(storeAgeCheck(null, now).passed).toBe(false);
  });
});

describe('chain checks', () => {
  const ok: ChainCheckInput = { targets: 20, fresh: 18, storesInAreas: 20, mapped: 18, basketOverlap: 0.75, crossChainRatio: 1, promoCurrent: 18 };
  it('all pass at their thresholds', () => {
    expect(chainChecks(ok).every((r) => r.passed)).toBe(true);
  });
  it.each([
    ['C1', { fresh: 17 }],
    ['C2', { mapped: 17 }],
    ['C3', { basketOverlap: 0.749 }],
    ['C4', { crossChainRatio: 0.69 }],
    ['C4', { crossChainRatio: 1.41 }],
  ] as const)('%s fails just past its threshold and sends the chain to PriceIL', (id, change) => {
    expect(pick(chainChecks({ ...ok, ...change }), id)).toMatchObject({ passed: false, action: 'chain-priceil' });
  });
  it('C4 is not evaluated without enough shared barcodes, and passes', () => {
    expect(pick(chainChecks({ ...ok, crossChainRatio: null }), 'C4')).toMatchObject({ passed: true, evaluated: false });
  });
  it('C5 only warns', () => {
    expect(pick(chainChecks({ ...ok, promoCurrent: 0 }), 'C5')).toMatchObject({ passed: false, action: 'warn' });
  });
  it('a chain with no targets fails C1', () => {
    expect(pick(chainChecks({ ...ok, targets: 0, fresh: 0 }), 'C1').passed).toBe(false);
  });
});

describe('inputs', () => {
  it('basketOverlap counts distinct eval barcodes', () => {
    expect(basketOverlap(new Set(['a', 'b', 'c']), ['a', 'a', 'b', 'd'])).toBe(2 / 3);
  });
  it('crossChainRatio is the median of price / median of the other chains', () => {
    const mine = prices(40, 11);
    expect(crossChainRatio(mine, [prices(40, 10), prices(40, 12), prices(40, 10)])).toBeCloseTo(1.1);
    expect(crossChainRatio(prices(29, 11), [prices(29, 10)])).toBeNull();
  });
  it('median', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe('agreement with PriceIL (C6)', () => {
  const pairs = (n: number, diff: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ priceil: 10, file: 10 * (1 + diff(i)) }));
  it('passes with median ≤ 2 % and ≥ 80 % within 5 %', () => {
    expect(agreementCheck(pairs(50, (i) => (i < 40 ? 0.02 : 0.2)))).toMatchObject({ passed: true, withinShare: 0.8, action: 'agreement-gate' });
  });
  it('fails on the median, on the within-5 % share, or with too few pairs', () => {
    expect(agreementCheck(pairs(50, () => 0.021)).passed).toBe(false);
    expect(agreementCheck(pairs(50, (i) => (i < 39 ? 0 : 0.2))).passed).toBe(false);
    expect(agreementCheck(pairs(29, () => 0)).passed).toBe(false);
  });
});

describe('chain source with hysteresis', () => {
  const green: CheckResult[] = chainChecks({ targets: 10, fresh: 10, storesInAreas: 10, mapped: 10, basketOverlap: 0.9, crossChainRatio: 1, promoCurrent: 10 });
  const red = chainChecks({ targets: 10, fresh: 5, storesInAreas: 10, mapped: 10, basketOverlap: 0.9, crossChainRatio: 1, promoCurrent: 10 });
  const start: ChainSourceState = { servedFrom: 'priceil', reason: null, passStreak: 0, agreementPassedAt: null, pinned: false };

  it('stays on PriceIL until the agreement check has passed, however green', () => {
    let s = start;
    for (let i = 0; i < 5; i++) s = nextChainSource(s, green);
    expect(s).toMatchObject({ servedFrom: 'priceil', reason: 'agreement-pending' });
  });

  it('switches to files after 2 consecutive green passes once C6 has passed', () => {
    const s1 = nextChainSource({ ...start, agreementPassedAt: '2026-12-10T08:00:00Z' }, green);
    expect(s1).toMatchObject({ servedFrom: 'priceil', passStreak: 1 });
    expect(nextChainSource(s1, green)).toMatchObject({ servedFrom: 'files', passStreak: 2, reason: null });
  });

  it('falls back on the first failing chain check and returns only after 2 green passes', () => {
    const onFiles: ChainSourceState = { ...start, servedFrom: 'files', passStreak: 7, agreementPassedAt: '2026-12-10T08:00:00Z' };
    const down = nextChainSource(onFiles, red);
    expect(down).toMatchObject({ servedFrom: 'priceil', reason: 'C1', passStreak: 0 });
    const one = nextChainSource(down, green);
    expect(one.servedFrom).toBe('priceil');
    expect(nextChainSource(nextChainSource(one, red), green).servedFrom).toBe('priceil'); // a red pass resets the streak
    expect(nextChainSource(one, green).servedFrom).toBe('files');
  });

  it('a C5 warning alone does not move the chain', () => {
    const warnOnly = chainChecks({ targets: 10, fresh: 10, storesInAreas: 10, mapped: 10, basketOverlap: 0.9, crossChainRatio: 1, promoCurrent: 0 });
    const onFiles: ChainSourceState = { ...start, servedFrom: 'files', passStreak: 3, agreementPassedAt: 'x' };
    expect(nextChainSource(onFiles, warnOnly).servedFrom).toBe('files');
  });

  it('a pinned chain keeps its source', () => {
    expect(nextChainSource({ ...start, servedFrom: 'files', pinned: true, agreementPassedAt: null }, red)).toMatchObject({ servedFrom: 'files', pinned: true });
  });

  it('uses the approved defaults', () => {
    expect(T.returnAfterPasses).toBe(2);
    expect(T.S1.maxAgeHours).toBe(36);
  });

  it("the owner's pin (prices:pin): priceil takes the chain off files and the checks no longer move it; auto hands it back", () => {
    const onFiles: ChainSourceState = { ...start, servedFrom: 'files', passStreak: 7, agreementPassedAt: '2026-12-10T08:00:00Z' };
    const pinned = pinChainSource(onFiles, 'priceil');
    expect(pinned).toEqual({ ...onFiles, servedFrom: 'priceil', reason: 'pinned', pinned: true });
    const green = [{ check: 'C1', passed: true, action: 'chain-priceil' }] as any;
    expect(nextChainSource(pinned, green, T).servedFrom).toBe('priceil');
    const auto = pinChainSource(pinned, 'auto');
    expect(auto).toMatchObject({ servedFrom: 'priceil', pinned: false, reason: 'unpinned: the next pass decides' });
    expect(nextChainSource(auto, green, T).servedFrom).toBe('files'); // C6 had passed
    expect(pinChainSource(start, 'auto')).toEqual(start);
  });
});
