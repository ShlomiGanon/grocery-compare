import { describe, expect, it } from 'vitest';
import { evaluateStore, missingProducts } from './evaluate';
import { priceBasket } from './promo';
import { rankOptions } from './rank';
import { scoreStore } from './scoring';
import type { EngineProduct, PriceQuote, PricedLine, Promo, PromoContext, ScoringConfig } from './types';

const now = new Date('2026-06-10T10:00:00Z');
const past = new Date('2026-01-01T00:00:00Z');
const future = new Date('2027-01-01T00:00:00Z');
const ctx = (clubs: string[] = []): PromoContext => ({ now, userClubs: new Set(clubs) });

const line = (productId: string, qty: number, unitPrice: number, isWeighted = false): PricedLine => ({
  productId, qty, unitPrice, isWeighted, priceUpdatedAt: now,
});
const base = { startsAt: past, endsAt: future };

const bundle = (id: string, productIds: string[], quantity: number, price: number, extra: Partial<Promo> = {}): Promo =>
  ({ ...base, id, label: id, scope: 'item', rule: 'bundle', productIds, quantity, price, ...extra }) as Promo;
const percent = (id: string, productIds: string[], pct: number, extra: Partial<Promo> = {}): Promo =>
  ({ ...base, id, label: id, scope: 'item', rule: 'percent', productIds, percent: pct, ...extra }) as Promo;

describe('promo engine: bundles & mix-and-match', () => {
  it('3 for 20 on a single product, remainder at regular price', () => {
    const r = priceBasket([line('milk', 4, 8)], [bundle('b', ['milk'], 3, 20)], ctx());
    expect(r.subtotal).toBe(32);
    expect(r.total).toBe(20 + 8);
    expect(r.savings).toBe(4);
  });

  it('mix-and-match: any 3 of group for 20 across different products', () => {
    const r = priceBasket(
      [line('a', 1, 9), line('b', 1, 8), line('c', 1, 7)],
      [bundle('mix', ['a', 'b', 'c'], 3, 20)],
      ctx(),
    );
    expect(r.total).toBe(20);
    expect(r.savings).toBe(4);
    // lump saving is fully attributed to lines
    expect(r.lines.reduce((s, l) => s + l.regularTotal - l.finalTotal, 0)).toBeCloseTo(4, 5);
  });

  it('bundle covers the most expensive units first', () => {
    const r = priceBasket([line('a', 3, 10), line('b', 1, 2)], [bundle('x', ['a', 'b'], 3, 15)], ctx());
    // 3×a (30) for 15 → total 15 + b(2) = 17
    expect(r.total).toBe(17);
  });

  it('does not apply when quantity is insufficient', () => {
    const r = priceBasket([line('a', 2, 10)], [bundle('b', ['a'], 3, 20)], ctx());
    expect(r.total).toBe(20);
    expect(r.savings).toBe(0);
  });

  it('respects maxApplications', () => {
    const r = priceBasket([line('a', 6, 10)], [bundle('b', ['a'], 3, 20, { maxApplications: 1 })], ctx());
    expect(r.total).toBe(20 + 30);
  });

  it('ignores a bundle that is more expensive than regular price', () => {
    const r = priceBasket([line('a', 3, 5)], [bundle('b', ['a'], 3, 20)], ctx());
    expect(r.total).toBe(15);
  });

  it('weighted items never join bundles', () => {
    const r = priceBasket([line('tom', 3, 10, true)], [bundle('b', ['tom'], 3, 10)], ctx());
    expect(r.total).toBe(30);
  });
});

describe('promo engine: overlapping promos compete for the same units', () => {
  it('chooses the globally best assignment, not each item’s local best', () => {
    // yogurt 10, milk 6. Promo A: any 2 of {yogurt, milk} for 10. Promo B: 50% off yogurt.
    // basket: 1 yogurt + 1 milk.
    //  A only: 10 (saves 6)           B only: 5 + 6 = 11 (saves 5)
    //  best is A. Local-best-per-item would give yogurt→B (save 5) and then milk can't bundle.
    const r = priceBasket([line('yogurt', 1, 10), line('milk', 1, 6)], [bundle('A', ['yogurt', 'milk'], 2, 10), percent('B', ['yogurt'], 50)], ctx());
    expect(r.total).toBe(10);
    expect(r.lines.flatMap((l) => l.promos.map((p) => p.promoId))).toEqual(['A', 'A']);
  });

  it('splits units between promos when that beats using one promo on all', () => {
    // 2 yogurt @10, 1 milk @6.  A: any 2 of {yogurt,milk} for 10.  B: 50% off yogurt.
    // option 1: A on (y,y)=20→10 (save 10) + milk 6 = 16
    // option 2: A on (y,m)=16→10 (save 6) + B on y 10→5 (save 5) = 15  ← best
    // option 3: B on both y (save 10) + milk = 16
    const r = priceBasket([line('yogurt', 2, 10), line('milk', 1, 6)], [bundle('A', ['yogurt', 'milk'], 2, 10), percent('B', ['yogurt'], 50)], ctx());
    expect(r.total).toBe(15);
    expect(r.optimal).toBe(true);
  });

  it('two bundles over the same product: a unit is never discounted twice', () => {
    // 4 units @10. P1: 2 for 15, P2: 3 for 20. Best: P2 + 1 regular = 30 or P1×2 = 30. Never < 30.
    const r = priceBasket([line('a', 4, 10)], [bundle('P1', ['a'], 2, 15), bundle('P2', ['a'], 3, 20)], ctx());
    expect(r.total).toBe(30);
    const used = r.lines[0].promos.reduce((s, p) => s + p.units, 0);
    expect(used).toBeLessThanOrEqual(4);
  });

  it('prefers the promo set that leaves cheaper leftovers (5 units, 3-for-20 vs 2-for-15)', () => {
    // 5 @10: P2(3 for 20)+P1(2 for 15) = 35 (save 15). Greedy-by-ratio on one promo alone: 3for20 + 2×10 = 40.
    const r = priceBasket([line('a', 5, 10)], [bundle('P1', ['a'], 2, 15), bundle('P2', ['a'], 3, 20)], ctx());
    expect(r.total).toBe(35);
  });

  it('percent promo with minQty only activates with enough units in the group', () => {
    const p = percent('p', ['a', 'b'], 20, { minQty: 3 });
    expect(priceBasket([line('a', 1, 10), line('b', 1, 10)], [p], ctx()).total).toBe(20);
    expect(priceBasket([line('a', 2, 10), line('b', 1, 10)], [p], ctx()).total).toBe(24);
  });
});

describe('promo engine: stacking', () => {
  it('non-stackable promos never combine on the same unit', () => {
    const r = priceBasket([line('a', 1, 100)], [percent('p10', ['a'], 10), percent('p20', ['a'], 20)], ctx());
    expect(r.total).toBe(80);
  });

  it('stackable percent promo applies on top of the winning promo', () => {
    const r = priceBasket([line('a', 1, 100)], [percent('p20', ['a'], 20), percent('s10', ['a'], 10, { stackable: true })], ctx());
    expect(r.total).toBe(72); // 100 → 80 → 72
  });
});

describe('promo engine: validity, club, basket-level conditions', () => {
  it('ignores promos outside their validity window', () => {
    const expired = percent('e', ['a'], 50, { endsAt: new Date('2026-06-01T00:00:00Z') });
    const notYet = percent('n', ['a'], 50, { startsAt: new Date('2026-07-01T00:00:00Z') });
    expect(priceBasket([line('a', 1, 10)], [expired, notYet], ctx()).total).toBe(10);
  });

  it('club-only promo applies only to members and is reported as club savings', () => {
    const club = percent('c', ['a'], 20, { clubId: 'club1' });
    const non = priceBasket([line('a', 1, 10)], [club], ctx());
    const mem = priceBasket([line('a', 1, 10)], [club], ctx(['club1']));
    expect(non.total).toBe(10);
    expect(non.clubSavings).toBe(0);
    expect(mem.total).toBe(8);
    expect(mem.clubSavings).toBe(2);
  });

  it('a member of a different club gets nothing', () => {
    expect(priceBasket([line('a', 1, 10)], [percent('c', ['a'], 20, { clubId: 'club1' })], ctx(['club2'])).total).toBe(10);
  });

  it('item promo with minPurchase needs the whole-basket regular subtotal to qualify', () => {
    const p = percent('p', ['a'], 50, { minPurchase: 100 });
    expect(priceBasket([line('a', 1, 10), line('b', 1, 50)], [p], ctx()).total).toBe(60);
    expect(priceBasket([line('a', 1, 10), line('b', 1, 90)], [p], ctx()).total).toBe(95);
  });

  it('basket percent promo applies after item promos, only when min purchase is met', () => {
    const bp: Promo = { ...base, id: 'bp', label: 'bp', scope: 'basket', rule: 'basket_percent', percent: 10, minPurchase: 100 };
    const r = priceBasket([line('a', 2, 60)], [bp, percent('p', ['a'], 50)], ctx());
    // subtotal 120 ≥ 100 → item promo: 120→60, basket 10% of 60 = 6 → 54
    expect(r.total).toBe(54);
    expect(r.basketPromos).toHaveLength(1);
    expect(priceBasket([line('a', 1, 60)], [bp], ctx()).total).toBe(60);
  });

  it('only the best non-stackable basket promo applies; stackable ones add on top', () => {
    const b1: Promo = { ...base, id: 'b1', label: 'b1', scope: 'basket', rule: 'basket_fixed', amount: 10 };
    const b2: Promo = { ...base, id: 'b2', label: 'b2', scope: 'basket', rule: 'basket_fixed', amount: 15 };
    const b3: Promo = { ...base, id: 'b3', label: 'b3', scope: 'basket', rule: 'basket_fixed', amount: 5, stackable: true };
    expect(priceBasket([line('a', 1, 100)], [b1, b2], ctx()).total).toBe(85);
    expect(priceBasket([line('a', 1, 100)], [b1, b2, b3], ctx()).total).toBe(80);
  });

  it('weighted fractional quantity with per-kg promo', () => {
    const p: Promo = { ...base, id: 'kg', label: 'kg', scope: 'item', rule: 'unit_price', productIds: ['tom'], price: 5 };
    const r = priceBasket([line('tom', 1.5, 8, true)], [p], ctx());
    expect(r.subtotal).toBe(12);
    expect(r.total).toBe(7.5);
  });

  it('optimizer cap falls back gracefully', () => {
    const r = priceBasket([line('a', 30, 10)], [bundle('b', ['a'], 3, 20)], { ...ctx(), maxStates: 3 });
    expect(r.optimal).toBe(false);
    expect(r.total).toBeLessThanOrEqual(300);
  });
});

describe('scoring', () => {
  const cfg: ScoringConfig = {
    costPerKm: 1.5, tripMultiplier: 2, distanceWeightMax: 2, circuityFactor: 1,
  };
  it('score = total + roundTripKm × costPerKm × effectiveWeight + reliability penalty', () => {
    const s = scoreStore({ finalTotal: 100, distanceKm: 3, reliabilityPenalty: 5, userDistanceWeight: 0.5 }, cfg);
    // roundTrip 6 km × 1.5 × (0.5×2=1) = 9
    expect(s.breakdown.distanceCost).toBe(9);
    expect(s.score).toBe(114);
  });
  it('weight 0 ignores distance; one-way config halves the trip', () => {
    expect(scoreStore({ finalTotal: 50, distanceKm: 10, userDistanceWeight: 0 }, cfg).score).toBe(50);
    const s = scoreStore({ finalTotal: 0, distanceKm: 4, userDistanceWeight: 0.5 }, { ...cfg, tripMultiplier: 1 });
    expect(s.breakdown.roundTripKm).toBe(4);
  });
});

/* ------------------------------ store evaluation ------------------------------ */

const prod = (id: string, over: Partial<EngineProduct> = {}): EngineProduct => ({
  id, nameHe: id, category: 'dairy', isWeighted: false, size: { value: 1, unit: 'l' }, ...over,
});
const quote = (storeId: string, productId: string, price: number, at = now): PriceQuote => ({ storeId, productId, price, priceUpdatedAt: at });
const cfg: ScoringConfig = {
  costPerKm: 1, tripMultiplier: 2, distanceWeightMax: 2, circuityFactor: 1,
};
const store = (id: string, distanceKm: number) => ({
  id, chainId: 'c', chainName: 'C', name: id, address: '', city: '', location: { lat: 0, lng: 0 }, distanceKm,
});
const evalAt = (id: string, dist: number, quotes: PriceQuote[], promos: Promo[] = [], over: object = {}) =>
  evaluateStore({
    store: store(id, dist),
    basket: [{ product: prod('milk'), qty: 2 }, { product: prod('bread', { category: 'bakery', size: null }), qty: 1 }],
    quotes: new Map(quotes.map((q) => [q.productId, q])),
    promos,
    userClubs: new Set(),
    userDistanceWeight: 0.5,
    now, scoring: cfg, staleAfterHours: 48, ...over,
  });

describe('store evaluation', () => {
  it('a store that lacks any basket item cannot be evaluated: it is never an option', () => {
    expect(() => evalAt('s', 1, [quote('s', 'milk', 6)])).toThrow(/every basket item/);
    expect(missingProducts([{ product: prod('milk'), qty: 2 }, { product: prod('bread'), qty: 1 }], new Map([['milk', quote('s', 'milk', 6)]]))).toEqual(['bread']);
  });

  it('prices every line and scores total + distance', () => {
    const o = evalAt('s', 1, [quote('s', 'milk', 6), quote('s', 'bread', 10)]);
    expect(o.finalTotal).toBe(22);
    expect(o.score).toBe(22 + 2);
    expect(o).not.toHaveProperty('missing');
  });


  it('flags stale prices using the configured threshold', () => {
    const old = new Date(now.getTime() - 72 * 3_600_000);
    const o = evalAt('s', 1, [quote('s', 'milk', 6, old), quote('s', 'bread', 10)]);
    expect(o.items.find((i) => i.productId === 'milk')!.isStale).toBe(true);
    expect(o.items.find((i) => i.productId === 'bread')!.isStale).toBe(false);
    expect(o.staleItemCount).toBe(1);
    expect(o.items[0].priceUpdatedAt).toBeTypeOf('string');
  });

  it('club discount only counts for members', () => {
    const club = percent('c', ['milk'], 50, { clubId: 'k' });
    const q = [quote('s', 'milk', 10), quote('s', 'bread', 10)];
    expect(evalAt('s', 1, q, [club]).finalTotal).toBe(30);
    const mem = evalAt('s', 1, q, [club], { userClubs: new Set(['k']) });
    expect(mem.finalTotal).toBe(20);
    expect(mem.clubSavings).toBe(10);
    expect(mem.appliedPromos[0].clubOnly).toBe(true);
  });

  it('prices differing in reliability add a score penalty (never to the shown total)', () => {
    const q = [{ ...quote('s', 'milk', 10), source: 'name' as const }, quote('s', 'bread', 10)];
    const o = evalAt('s', 1, q, [], { scoring: { ...cfg, fallbackPenaltyRate: 0.1 } });
    expect(o.unreliableItemCount).toBe(1);
    expect(o.scoreBreakdown.reliabilityPenalty).toBe(2); // 10% of 2 × 10
    expect(o.finalTotal).toBe(30);
  });
});

describe('ranking', () => {
  it('ranks by score, returns exactly one store per option and writes explanations', () => {
    const q = (s: string, p: number) => [quote(s, 'milk', p), quote(s, 'bread', p)];
    const near = evalAt('near', 0.5, q('near', 12));
    const cheapFar = evalAt('far', 9, q('far', 8));
    const cheapNear = evalAt('best', 1, q('best', 9));
    const ranked = rankOptions([near, cheapFar, cheapNear], 2);
    expect(ranked[0].store.id).toBe('best');
    expect(ranked).toHaveLength(2);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].explanation).toContain('הבחירה המשתלמת ביותר');
    expect(ranked[1].explanation.length).toBeGreaterThan(0);
    expect(ranked[0]).not.toHaveProperty('stores');
  });
});
