import { describe, expect, it } from 'vitest';
import { priceBasket } from './promo';
import type { MinPurchaseBasis, PricedLine, Promo } from './types';

const now = new Date('2026-06-10T10:00:00Z');
const base = { startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2027-01-01T00:00:00Z') };
const line = (productId: string, qty: number, unitPrice: number): PricedLine => ({ productId, qty, unitPrice, isWeighted: false, priceUpdatedAt: now });
const pct = (id: string, productIds: string[], percent: number, extra: Partial<Promo> = {}): Promo =>
  ({ ...base, id, label: id, scope: 'item', rule: 'percent', productIds, percent, ...extra }) as Promo;
const run = (lines: PricedLine[], promos: Promo[], minPurchaseBasis?: MinPurchaseBasis) =>
  priceBasket(lines, promos, { now, userClubs: new Set(), minPurchaseBasis });

describe('minPurchase basis', () => {
  // a=100, b=50. U: 50% off b (always). C: 10% off a, needs min purchase 120.
  const lines = [line('a', 1, 100), line('b', 1, 50)];
  const promos = [pct('U', ['b'], 50), pct('C', ['a'], 10, { minPurchase: 120 })];

  it('regular (default): threshold is checked on the regular-price subtotal (150 >= 120, so C applies)', () => {
    expect(run(lines, promos).total).toBe(115); // 150 - 25 - 10
    expect(run(lines, promos, 'regular').total).toBe(115);
  });

  it('after_item_promos: threshold is checked on the post-promo total; C would drop it to 115 < 120 so C is NOT enabled', () => {
    const r = run(lines, promos, 'after_item_promos');
    expect(r.total).toBe(125); // only U
    expect(r.lines.flatMap((l) => l.promos.map((p) => p.promoId))).toEqual(['U']);
  });

  it('both bases agree when the threshold is still met after the promo itself', () => {
    const l = [line('a', 1, 200)];
    const p = [pct('C', ['a'], 10, { minPurchase: 120 })];
    expect(run(l, p, 'regular').total).toBe(180);
    expect(run(l, p, 'after_item_promos').total).toBe(180);
  });

  it('both bases reject when even the regular subtotal is too low', () => {
    const l = [line('a', 1, 100)];
    const p = [pct('C', ['a'], 10, { minPurchase: 120 })];
    expect(run(l, p, 'regular').total).toBe(100);
    expect(run(l, p, 'after_item_promos').total).toBe(100);
  });

  it('after_item_promos picks the best self-consistent set of conditional promos', () => {
    // a=100, c=60. C1: 20% off a, min 150. C2: 10% off c, min 100.
    // regular subtotal 160 -> both eligible: 160 - 20 - 6 = 134
    // after: {C1,C2} -> 134 < 150 invalid; {C1} -> 140 < 150 invalid; {C2} -> 154 >= 100 valid; {} valid.
    // best consistent = {C2} -> 154.
    const l = [line('a', 1, 100), line('c', 1, 60)];
    const p = [pct('C1', ['a'], 20, { minPurchase: 150 }), pct('C2', ['c'], 10, { minPurchase: 100 })];
    expect(run(l, p, 'regular').total).toBe(134);
    expect(run(l, p, 'after_item_promos').total).toBe(154);
  });

  it('basket-level promo: regular basis uses the regular subtotal, after_item_promos the post-item-promo total', () => {
    const l = [line('a', 1, 110)];
    const p: Promo[] = [
      pct('P', ['a'], 20),
      { ...base, id: 'B', label: 'B', scope: 'basket', rule: 'basket_fixed', amount: 10, minPurchase: 100 },
    ];
    expect(run(l, p, 'regular').total).toBe(78); // 110 >= 100 -> 88 - 10
    expect(run(l, p, 'after_item_promos').total).toBe(88); // 88 < 100 -> no basket promo
  });

  it('stackable promo thresholds follow the basis too', () => {
    const l = [line('a', 1, 110)];
    const p = [pct('P', ['a'], 20), pct('S', ['a'], 10, { stackable: true, minPurchase: 100 })];
    expect(run(l, p, 'regular').total).toBeCloseTo(79.2, 5); // 110 -> 88 -> 79.2
    expect(run(l, p, 'after_item_promos').total).toBe(88);
  });
});
