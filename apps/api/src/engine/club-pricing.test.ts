import { describe, expect, it } from 'vitest';
import { applyClubPricing } from './clubs';
import { evaluateStore } from './evaluate';
import { rankOptions } from './rank';
import type { EngineProduct, PriceQuote, Promo, ScoringConfig } from './types';

/**
 * Phase 9: club pricing end to end in the engine, composed as the compare service does it (applyClubPricing → evaluateStore →
 * rankOptions): the member price the source supplies (a club-only unit_price promotion), its validity, and its effect on the ranking;
 * plus how the distance weight moves the balanced ranking.
 */
const now = new Date('2026-06-10T10:00:00Z');
const past = new Date('2026-01-01T00:00:00Z');
const future = new Date('2027-01-01T00:00:00Z');
const cfg: ScoringConfig = { costPerKm: 1, tripMultiplier: 2, distanceWeightMax: 2, circuityFactor: 1 };
const milk: EngineProduct = { id: 'milk', nameHe: 'חלב', category: 'dairy', isWeighted: false, size: { value: 1, unit: 'l' } };
const bread: EngineProduct = { id: 'bread', nameHe: 'לחם', category: 'bakery', isWeighted: false, size: null };
const basket = [{ product: milk, qty: 2 }, { product: bread, qty: 1 }];
const quote = (storeId: string, productId: string, price: number): PriceQuote => ({ storeId, productId, price, priceUpdatedAt: now });
/** the member price as the source supplies it: each unit of `productId` costs `price` for members of `clubId` */
const memberPrice = (id: string, productId: string, price: number, clubId: string, extra: Partial<Promo> = {}): Promo =>
  ({ id, label: `מחיר חבר ${id}`, scope: 'item', rule: 'unit_price', productIds: [productId], price, clubId, startsAt: past, endsAt: future, ...extra }) as Promo;

/** one store as the service evaluates it: club promotions filtered first, then priced and scored */
function option(id: string, distanceKm: number, prices: { milk: number; bread: number }, promos: Promo[], o: { clubs?: string[]; chainHasClubData?: boolean; weight?: number } = {}) {
  const userClubs = new Set(o.clubs ?? []);
  const kept = applyClubPricing(promos, { chainHasClubData: o.chainHasClubData ?? true, userClubs }).promos;
  return evaluateStore({
    store: { id, chainId: `chain-${id}`, chainName: id, name: id, address: '', city: '', location: { lat: 0, lng: 0 }, distanceKm },
    basket,
    quotes: new Map([quote(id, 'milk', prices.milk), quote(id, 'bread', prices.bread)].map((q) => [q.productId, q])),
    promos: kept,
    userClubs,
    userDistanceWeight: o.weight ?? 0.5,
    now,
    scoring: cfg,
    staleAfterHours: 48,
  });
}

describe('club pricing: the member price the source supplies', () => {
  const club = [memberPrice('m', 'milk', 7, 'club-a')];

  it('a member pays the member price; the difference is reported as club savings, apart from regular savings', () => {
    const member = option('s', 1, { milk: 10, bread: 5 }, club, { clubs: ['club-a'] });
    expect(member.finalTotal).toBe(2 * 7 + 5);
    expect(member.clubSavings).toBe(6);
    expect(member.items.find((i) => i.productId === 'milk')!.finalTotal).toBe(14);
    expect(member.appliedPromos.every((p) => p.clubOnly)).toBe(true);
  });

  it('a non-member, a member of another club, or a chain without club data: the regular price', () => {
    for (const o of [{}, { clubs: ['club-b'] }, { clubs: ['club-a'], chainHasClubData: false }]) {
      const r = option('s', 1, { milk: 10, bread: 5 }, club, o);
      expect(r.finalTotal).toBe(25);
      expect(r.clubSavings).toBe(0);
    }
  });

  it('an expired or not yet valid member price never counts, even for a member', () => {
    for (const extra of [{ endsAt: new Date('2026-06-01T00:00:00Z') }, { startsAt: new Date('2026-07-01T00:00:00Z') }]) {
      const r = option('s', 1, { milk: 10, bread: 5 }, [memberPrice('m', 'milk', 7, 'club-a', extra)], { clubs: ['club-a'] });
      expect(r.finalTotal).toBe(25);
      expect(r.clubSavings).toBe(0);
    }
  });

  it('a member price higher than the regular one is not used', () => {
    const r = option('s', 1, { milk: 10, bread: 5 }, [memberPrice('m', 'milk', 12, 'club-a')], { clubs: ['club-a'] });
    expect(r.finalTotal).toBe(25);
  });
});

describe('club pricing changes the ranking only for members', () => {
  // A: regular 10 + member price 6 on milk; B: 8, no club
  const stores = (o: { clubs?: string[]; chainHasClubData?: boolean }) => [
    option('A', 2, { milk: 10, bread: 5 }, [memberPrice('m', 'milk', 6, 'club-a')], o),
    option('B', 2, { milk: 8, bread: 5 }, [], o),
  ];
  const order = (o: { clubs?: string[]; chainHasClubData?: boolean }) => rankOptions(stores(o), 5, 'cheapest').map((x) => [x.store.id, x.finalTotal]);

  it('member of A’s club: A is the cheapest (17 vs 21)', () => {
    expect(order({ clubs: ['club-a'] })).toEqual([['A', 17], ['B', 21]]);
  });
  it('not a member: B is the cheapest (21 vs 25)', () => {
    expect(order({})).toEqual([['B', 21], ['A', 25]]);
  });
  it('the user ticked the club but A’s chain has no club data: B stays first', () => {
    expect(order({ clubs: ['club-a'], chainHasClubData: false })).toEqual([['B', 21], ['A', 25]]);
  });
});

describe('balanced ranking follows the distance weight', () => {
  // cheap but far (20 at 6 km) vs dearer but near (24 at 0.5 km)
  const both = (weight: number) => [option('far', 6, { milk: 7.5, bread: 5 }, [], { weight }), option('near', 0.5, { milk: 9.5, bread: 5 }, [], { weight })];
  it('weight 0: distance does not count, balanced orders like cheapest', () => {
    expect(rankOptions(both(0), 5, 'balanced').map((o) => o.store.id)).toEqual(['far', 'near']);
    expect(rankOptions(both(0), 5, 'cheapest').map((o) => o.store.id)).toEqual(['far', 'near']);
  });
  it('weight 1: the near store wins (score 24 + 2 vs 20 + 24)', () => {
    const ranked = rankOptions(both(1), 5, 'balanced');
    expect(ranked.map((o) => o.store.id)).toEqual(['near', 'far']);
    expect(ranked.map((o) => o.score)).toEqual([26, 44]);
  });
  it('the weight never changes a shown total', () => {
    expect(both(0).map((o) => o.finalTotal)).toEqual(both(1).map((o) => o.finalTotal));
  });
});
