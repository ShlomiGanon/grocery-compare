/**
 * Engine domain types. The engine is PURE: no I/O, no clock (now is injected),
 * no knowledge of providers. All money is shekels incl. VAT (Israeli shelf prices).
 */

export interface EngineProduct {
  id: string;
  nameHe: string;
  category: string;
  isWeighted: boolean;
  size: { value: number; unit: 'kg' | 'l' | 'unit' } | null;
}

import type { ItemMatch } from '@grocery/shared';

export type PriceSource = 'exact' | 'name' | 'chain';

export interface PriceQuote {
  storeId: string;
  productId: string;
  /** Per unit, or per kg when weighted. VAT included. */
  price: number;
  priceUpdatedAt: Date;
  /** reliability of the price (default exact) */
  source?: PriceSource;
  /** for name-matched prices: what the store actually matched */
  match?: ItemMatch;
}

/* ---------------------------- promotions ---------------------------- */

interface PromoBase {
  id: string;
  label: string;
  /** Only members of this club get it. Null/undefined = public. */
  clubId?: string | null;
  startsAt: Date;
  endsAt: Date;
  /**
   * Basket-level condition: the REGULAR-price subtotal of the whole basket
   * (all available items, before any promo) must be >= this. Evaluated against
   * the regular subtotal so the condition is independent of which promos win.
   */
  minPurchase?: number | null;
  /** Max times this promo may be applied in one basket (bundle applications). */
  maxApplications?: number | null;
}

/** Item-level promos act on a GROUP of products (mix-and-match). */
interface ItemPromoBase extends PromoBase {
  scope: 'item';
  productIds: string[];
  /**
   * Only meaningful for `percent`: the source says it may be combined with another promo.
   * A stackable promo does not consume units; it is applied on top of whatever the
   * unit already got. Everything else NEVER stacks (a unit gets at most one promo).
   */
  stackable?: boolean;
}

/** "any `quantity` of the group for `price`" (e.g. 3 for ₪20). Whole-unit products only. */
export interface BundlePromo extends ItemPromoBase {
  rule: 'bundle';
  quantity: number;
  price: number;
}
/** `percent`% off each covered unit; `minQty` units of the group needed to activate. */
export interface PercentPromo extends ItemPromoBase {
  rule: 'percent';
  percent: number;
  minQty?: number;
}
/** Each covered unit (kg) costs `price`; `minQty` units of the group needed to activate. */
export interface UnitPricePromo extends ItemPromoBase {
  rule: 'unit_price';
  price: number;
  minQty?: number;
}
export interface BasketPercentPromo extends PromoBase {
  scope: 'basket';
  rule: 'basket_percent';
  percent: number;
  stackable?: boolean;
}
export interface BasketFixedPromo extends PromoBase {
  scope: 'basket';
  rule: 'basket_fixed';
  amount: number;
  stackable?: boolean;
}

export type ItemPromo = BundlePromo | PercentPromo | UnitPricePromo;
export type BasketPromo = BasketPercentPromo | BasketFixedPromo;
export type Promo = ItemPromo | BasketPromo;

/* ------------------------------ pricing ------------------------------ */

export interface BasketLine {
  product: EngineProduct;
  qty: number;
}

export interface PricedLine {
  productId: string;
  qty: number;
  /** Weighted lines never join bundles; their (fractional) qty is one chunk for per-kg promos. */
  isWeighted: boolean;
  unitPrice: number;
  priceUpdatedAt: Date;
  source?: PriceSource;
  match?: ItemMatch;
}

export interface LinePromoUse {
  promoId: string;
  label: string;
  clubOnly: boolean;
  savings: number;
  units: number;
}

export interface PricedLineResult extends PricedLine {
  regularTotal: number;
  finalTotal: number;
  promos: LinePromoUse[];
}

export interface BasketPromoUse {
  promoId: string;
  label: string;
  clubOnly: boolean;
  savings: number;
}

export interface BasketPricing {
  lines: PricedLineResult[];
  basketPromos: BasketPromoUse[];
  subtotal: number;
  savings: number;
  clubSavings: number;
  total: number;
  /** false if the optimiser hit its state/time bound and returned a best-effort (greedy-completed) answer. */
  optimal: boolean;
  statesExplored: number;
}

export type MinPurchaseBasis = 'regular' | 'after_item_promos';

export interface PromoContext {
  now: Date;
  /** club ids the user belongs to */
  userClubs: ReadonlySet<string>;
  /** safety cap for the search (states explored, shared across the whole call) */
  maxStates?: number;
  /** wall-clock cap for the search in ms (default: none) */
  maxMillis?: number;
  /** what minPurchase is compared against. Default 'regular'. */
  minPurchaseBasis?: MinPurchaseBasis;
}

/* ------------------------------ scoring ------------------------------ */

export interface ScoringConfig {
  costPerKm: number;
  /** distance cost is multiplied by this: 2 = round trip home→store→home, 1 = one way. */
  tripMultiplier: number;
  /** effective weight = userWeight(0..1) × distanceWeightMax. 0.5 with max 2 => 1 (neutral). */
  distanceWeightMax: number;
  /** straight-line → road distance estimate. 1 = use straight line as-is. */
  circuityFactor: number;
  /** fraction of the line total added to the score for prices matched by name / borrowed from another branch (default 0) */
  fallbackPenaltyRate?: number;
}
