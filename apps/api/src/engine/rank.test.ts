import { describe, expect, it } from 'vitest';
import type { CompareOption, RankingMode } from '@grocery/shared';
import { rankOptions } from './rank';

/** a fixed fixture: store id, total, distance, score, missing product ids (the basket is p1, p2, p3 at ₪10, ₪10, ₪10 by default) */
function opt(id: string, total: number, km: number, score: number, missing: string[] = [], precision: 'exact' | 'city' = 'exact'): CompareOption {
  const all = ['p1', 'p2', 'p3'];
  const have = all.filter((p) => !missing.includes(p));
  const per = total / have.length;
  return {
    rank: 0,
    store: { id, chainId: 'c' + id, chainName: 'רשת ' + id, name: 'סניף ' + id, address: '', city: 'עיר', location: { lat: 32, lng: 34.8 }, locationPrecision: precision },
    distanceKm: km,
    items: have.map((p) => ({ productId: p, nameHe: p, qty: 1, unitPrice: per, regularTotal: per, finalTotal: per, appliedPromos: [], priceUpdatedAt: '2026-12-01T00:00:00Z', isStale: false, priceSource: 'exact' as const, match: null, promo: null, clubPrice: null, promoEndsAt: null })),
    appliedPromos: [],
    subtotal: total,
    savings: 0,
    clubSavings: 0,
    finalTotal: total,
    score,
    scoreBreakdown: { finalTotal: total, distanceCost: score - total, reliabilityPenalty: 0, roundTripKm: km * 2, costPerKm: 1.5, effectiveDistanceWeight: 1 },
    staleItemCount: 0,
    unreliableItemCount: 0,
    optimal: true,
    explanation: '',
    complete: missing.length === 0,
    missingItems: missing.map((p) => ({ productId: p, nameHe: 'מוצר ' + p })),
    basketItemCount: all.length,
    relative: { totalDiff: 0, sameItemsOnly: false, distanceDiffKm: null },
    comparisonLine: '',
    promoData: { state: 'none' as const, publishedAt: null },
    priceSource: null,
    pricesPublishedAt: null,
  };
}

/**
 *          total  km   score   missing
 *  A       100    5    115     -        cheapest full basket, far
 *  B       110    1    113     -        nearest full basket, best score
 *  C       105    3    114     -        in between
 *  P        30    0.5   31.5   p2, p3   partial: cheap and nearest of all, but lacks two items
 *  Q        60    2     66     p3       partial: lacks one item
 */
const fixture = () => [opt('A', 100, 5, 115), opt('B', 110, 1, 113), opt('C', 105, 3, 114), opt('P', 30, 0.5, 31.5, ['p2', 'p3']), opt('Q', 60, 2, 66, ['p3'])];
const order = (mode: RankingMode, list = fixture(), topN = 10) => rankOptions(list, topN, mode).map((o) => o.store.id);

describe('ranking modes on a fixed fixture', () => {
  it('cheapest: full baskets by total; then partial stores, fewest missing first', () => {
    expect(order('cheapest')).toEqual(['A', 'C', 'B', 'Q', 'P']);
  });
  it('nearest: full baskets by distance; then partial stores, fewest missing first', () => {
    expect(order('nearest')).toEqual(['B', 'C', 'A', 'Q', 'P']);
  });
  it('balanced: full baskets by the combined score; then partial stores', () => {
    expect(order('balanced')).toEqual(['B', 'C', 'A', 'Q', 'P']);
  });
  it('ranks run over both groups, and topN applies to each group', () => {
    const r = rankOptions(fixture(), 2, 'cheapest');
    expect(r.map((o) => [o.store.id, o.rank])).toEqual([['A', 1], ['C', 2], ['Q', 3], ['P', 4]]);
  });
});

describe('a partial store never outranks a full one', () => {
  it('in every mode, whatever its total, distance or score', () => {
    for (const mode of ['cheapest', 'nearest', 'balanced'] as const) {
      const r = rankOptions(fixture(), 10, mode);
      const firstPartial = r.findIndex((o) => !o.complete);
      expect(r.slice(firstPartial).every((o) => !o.complete)).toBe(true);
      expect(r.slice(0, firstPartial).every((o) => o.complete)).toBe(true);
    }
  });
  it('with no full basket at all, the partial stores are still listed (fewest missing first)', () => {
    expect(order('cheapest', [opt('P', 30, 0.5, 31.5, ['p2', 'p3']), opt('Q', 60, 2, 66, ['p3'])])).toEqual(['Q', 'P']);
  });
});

describe('deterministic tie-break', () => {
  it('cheapest: equal totals go by distance, then store id; the input order never matters', () => {
    const list = () => [opt('Z', 100, 2, 110), opt('Y', 100, 1, 110), opt('X', 100, 1, 110)];
    expect(order('cheapest', list())).toEqual(['X', 'Y', 'Z']);
    expect(order('cheapest', list().reverse())).toEqual(['X', 'Y', 'Z']);
  });
  it('nearest: equal distances go by total, then store id', () => {
    const list = () => [opt('Z', 90, 1, 100), opt('Y', 80, 1, 100), opt('X', 80, 1, 100)];
    expect(order('nearest', list())).toEqual(['X', 'Y', 'Z']);
    expect(order('nearest', list().reverse())).toEqual(['X', 'Y', 'Z']);
  });
  it('balanced: equal scores go by total, then distance, then store id', () => {
    const list = () => [opt('Z', 100, 1, 110), opt('Y', 90, 2, 110), opt('X', 90, 2, 110)];
    expect(order('balanced', list())).toEqual(['X', 'Y', 'Z']);
    expect(order('balanced', list().reverse())).toEqual(['X', 'Y', 'Z']);
  });
});

describe('comparison line: vs. the cheapest total and vs. the nearest store', () => {
  const byId = (mode: RankingMode = 'cheapest') => Object.fromEntries(rankOptions(fixture(), 10, mode).map((o) => [o.store.id, o]));

  it('full baskets: whole totals, the nearest store among all listed (partial ones included)', () => {
    const r = byId();
    expect(r.A.comparisonLine).toBe('הזול ביותר · +4.5 ק״מ מהקרוב ביותר');
    expect(r.B.comparisonLine).toBe('+₪10 מהזול ביותר · +0.5 ק״מ מהקרוב ביותר');
    expect(r.B.relative).toEqual({ totalDiff: 10, sameItemsOnly: false, distanceDiffKm: 0.5 });
    expect(r.P.comparisonLine).toMatch(/· הקרוב ביותר$/);
  });

  it('partial stores: only the items both carry are compared, and the line says so', () => {
    const r = byId();
    // Q carries p1, p2 at ₪30 each; the cheapest full basket (A) charges ₪33.33 each for them
    expect(r.Q.relative.sameItemsOnly).toBe(true);
    expect(r.Q.relative.totalDiff).toBeCloseTo(60 - 200 / 3, 2);
    expect(r.Q.comparisonLine).toBe('זול ב-₪6.67 מהזול ביותר על אותם מוצרים · +1.5 ק״מ מהקרוב ביותר');
    expect(r.Q.explanation).toContain('חסר מוצר אחד מתוך 3');
    expect(r.Q.explanation).toContain('אינו סכום של סל מלא');
  });

  it('the same in every mode (the references do not depend on the order)', () => {
    for (const mode of ['nearest', 'balanced'] as const) expect(byId(mode).B.comparisonLine).toBe(byId('cheapest').B.comparisonLine);
  });

  it('a store placed at its city centre gets no precise distance figure', () => {
    const r = rankOptions([opt('A', 100, 5, 115), opt('K', 90, 2, 95, [], 'city')], 10, 'cheapest');
    const k = r.find((o) => o.store.id === 'K')!;
    expect(k.comparisonLine).toBe('הזול ביותר · מיקום משוער');
    expect(k.relative.distanceDiffKm).toBeNull();
  });

  it('the first card explains the mode it was ranked by', () => {
    expect(rankOptions(fixture(), 10, 'cheapest')[0].explanation).toMatch(/^הסל המלא הזול ביותר/);
    expect(rankOptions(fixture(), 10, 'nearest')[0].explanation).toMatch(/^החנות הקרובה ביותר עם הסל המלא/);
    expect(rankOptions(fixture(), 10, 'balanced')[0].explanation).toMatch(/^הבחירה המשתלמת ביותר/);
  });
});
