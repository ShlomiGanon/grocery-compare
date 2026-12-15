import type { AppliedPromo, CompareItem, CompareOption, UnlocatedOption } from '@grocery/shared';
import { priceBasket } from './promo';
import { scoreStore } from './scoring';
import type { BasketLine, BasketPricing, MinPurchaseBasis, PriceQuote, PricedLine, Promo, ScoringConfig } from './types';

export interface StoreInfo {
  id: string;
  chainId: string;
  chainName: string;
  name: string;
  address: string;
  city: string;
  /** null when the store's location is unknown (locationPrecision 'unknown') */
  location: { lat: number; lng: number } | null;
  /**
   * one-way distance in km (straight line or routed). For city-level stores: distance to the city centre, never below the configured
   * typical in-city distance. null when the location is unknown: the store is then scored on price only (no travel cost).
   */
  distanceKm: number | null;
  /** exact = coordinates from the source; address = geocoded street address; city = city centre (approximate); manual = fixed by hand; unknown = no location */
  locationPrecision?: 'exact' | 'address' | 'city' | 'manual' | 'unknown';
}
/** a store with a known position (what a radius search returns) */
export type LocatedStoreInfo = StoreInfo & { location: { lat: number; lng: number }; distanceKm: number; locationPrecision?: 'exact' | 'address' | 'city' | 'manual' };
/** the engine's result for one store: a CompareOption for a located store, an UnlocatedOption for a store with no known location */
export type EvaluatedOption = CompareOption | UnlocatedOption;
export const isUnlocated = (o: EvaluatedOption): o is UnlocatedOption => o.store.locationPrecision === 'unknown';

export interface EvaluateInput {
  store: StoreInfo;
  /** the basket to price: EVERY line must have a quote at this store (stores missing an item are never evaluated) */
  basket: BasketLine[];
  /** quotes available at THIS store, keyed by canonical product id */
  quotes: Map<string, PriceQuote>;
  promos: Promo[];
  userClubs: ReadonlySet<string>;
  userDistanceWeight: number;
  now: Date;
  scoring: ScoringConfig;
  staleAfterHours: number;
  promo?: { minPurchaseBasis?: MinPurchaseBasis; maxStates?: number; maxMillis?: number };
  /** the store's promotion data (default: none) */
  promoData?: CompareOption['promoData'];
  /** where the store's regular prices came from (basket sources; default: none, as for demo data) */
  storePriceSource?: { source: 'files' | 'priceil'; publishedAt: string | null };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Basket products this store has no quote for. A store with any of these is not a candidate at all. */
export function missingProducts(basket: BasketLine[], quotes: ReadonlyMap<string, PriceQuote>): string[] {
  return basket.filter((b) => !quotes.has(b.product.id)).map((b) => b.product.id);
}

/** a store's basket priced and scored: everything the ranking orders by, without the per-line detail (Phase 11 Layer 3) */
export interface StorePricing {
  lines: PricedLine[];
  pricing: BasketPricing;
  reliabilityPenalty: number;
  score: number;
  breakdown: CompareOption['scoreBreakdown'];
}

/** The priced half of `evaluateStore`: the promotion search, the reliability penalty and the score. */
export function priceStore(input: EvaluateInput): StorePricing {
  const { store, basket, quotes, now, scoring } = input;
  const lines: PricedLine[] = [];
  for (const b of basket) {
    const q = quotes.get(b.product.id);
    if (!q) throw new Error('evaluateStore: the store does not carry every basket item (filter incomplete stores first)');
    lines.push({
      productId: b.product.id,
      qty: b.qty,
      unitPrice: q.price,
      priceUpdatedAt: q.priceUpdatedAt,
      isWeighted: b.product.isWeighted,
      source: q.source,
      match: q.match,
    });
  }
  const pricing = priceBasket(lines, input.promos, { now, userClubs: input.userClubs, ...input.promo });
  // the same sum, in the same order, as over the detailed items (lines not priced 'exact')
  const sources = new Map(lines.map((l) => [l.productId, l.source ?? 'exact'] as const));
  const reliabilityPenalty = pricing.lines.reduce((s, l) => ((sources.get(l.productId) ?? 'exact') !== 'exact' ? s + l.regularTotal * (scoring.fallbackPenaltyRate ?? 0) : s), 0);
  const { score, breakdown } = scoreStore(
    { finalTotal: pricing.total, distanceKm: store.distanceKm ?? 0, reliabilityPenalty, userDistanceWeight: input.userDistanceWeight },
    scoring,
  );
  return { lines, pricing, reliabilityPenalty, score, breakdown };
}

/**
 * Prices one basket at one store and scores it. `rank` and `explanation` are filled by the ranker. `priced` is this input's
 * `priceStore` result when the caller has it already (the fast path prices every store first and details only those it shows).
 */
export function evaluateStore(input: EvaluateInput & { store: LocatedStoreInfo }, priced?: StorePricing): CompareOption;
export function evaluateStore(input: EvaluateInput, priced?: StorePricing): EvaluatedOption;
export function evaluateStore(input: EvaluateInput, priced: StorePricing = priceStore(input)): EvaluatedOption {
  const { store, basket, now } = input;
  const staleMs = input.staleAfterHours * 3_600_000;
  const names = new Map(basket.map((b) => [b.product.id, b.product.nameHe] as const));
  const { lines, pricing, score, breakdown } = priced;
  const sources = new Map(lines.map((l) => [l.productId, l.source ?? 'exact'] as const));
  const matches = new Map(lines.map((l) => [l.productId, l.match ?? null] as const));

  const promoById = new Map(input.promos.map((p) => [p.id, p]));
  const items: CompareItem[] = pricing.lines.map((l) => {
    // the promotion that saved most on this line, its end, and the member price when a club promotion is involved
    const best = [...l.promos].sort((a, b) => b.savings - a.savings)[0];
    const club = l.promos.some((p) => p.clubOnly);
    return {
    productId: l.productId,
    nameHe: names.get(l.productId) ?? l.productId,
    qty: l.qty,
    unitPrice: l.unitPrice,
    regularTotal: l.regularTotal,
    finalTotal: l.finalTotal,
    appliedPromos: l.promos.map((p) => ({
      promoId: p.promoId,
      label: p.label,
      scope: 'item' as const,
      savings: p.savings,
      clubOnly: p.clubOnly,
      units: p.units,
    })),
    priceUpdatedAt: l.priceUpdatedAt.toISOString(),
    isStale: now.getTime() - l.priceUpdatedAt.getTime() > staleMs,
    priceSource: sources.get(l.productId) ?? 'exact',
    match: matches.get(l.productId) ?? null,
    promo: best ? { label: best.label, clubOnly: best.clubOnly } : null,
    clubPrice: club && l.qty > 0 ? r2(l.finalTotal / l.qty) : null,
    promoEndsAt: best ? (promoById.get(best.promoId)?.endsAt.toISOString() ?? null) : null,
    };
  });
  const unreliable = items.filter((i) => i.priceSource !== 'exact');

  // dedupe promos across lines (a mix-and-match promo spans several lines)
  const merged = new Map<string, AppliedPromo>();
  for (const it of items)
    for (const p of it.appliedPromos) {
      const e = merged.get(p.promoId);
      if (e) {
        e.savings = r2(e.savings + p.savings);
        e.units = (e.units ?? 0) + (p.units ?? 0);
      } else merged.set(p.promoId, { ...p });
    }
  for (const b of pricing.basketPromos)
    merged.set(b.promoId, { promoId: b.promoId, label: b.label, scope: 'basket', savings: b.savings, clubOnly: b.clubOnly, units: null });

  const storeFields = { id: store.id, chainId: store.chainId, chainName: store.chainName, name: store.name, address: store.address, city: store.city };
  const located =
    store.location && store.distanceKm !== null && store.locationPrecision !== 'unknown'
      ? { store: { ...storeFields, location: store.location, locationPrecision: store.locationPrecision ?? 'exact' }, distanceKm: r2(store.distanceKm) }
      : { store: { ...storeFields, location: null, locationPrecision: 'unknown' as const }, distanceKm: null };
  return {
    rank: 0,
    ...located,
    items,
    appliedPromos: [...merged.values()],
    subtotal: pricing.subtotal,
    savings: r2(pricing.savings),
    clubSavings: pricing.clubSavings,
    finalTotal: pricing.total,
    score,
    scoreBreakdown: breakdown,
    staleItemCount: items.filter((i) => i.isStale).length,
    unreliableItemCount: unreliable.length,
    optimal: pricing.optimal,
    explanation: '',
    // a store with missing items is priced on the items it carries; the caller marks it (complete, missingItems, basketItemCount)
    complete: true,
    missingItems: [],
    basketItemCount: basket.length,
    // filled by the ranker
    relative: { totalDiff: 0, sameItemsOnly: false, distanceDiffKm: null },
    comparisonLine: '',
    promoData: input.promoData ?? { state: 'none', publishedAt: null },
    priceSource: input.storePriceSource?.source ?? null,
    pricesPublishedAt: input.storePriceSource?.publishedAt ?? null,
  };
}
