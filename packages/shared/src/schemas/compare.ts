import { z } from 'zod';
import { ChainClubSchema, LatLngSchema } from './catalog';

/* ------------------------------ request ------------------------------ */

export const BasketItemInputSchema = z.object({
  /** Canonical product id (see ProductSchema.id). */
  productId: z.string().min(1),
  /** Units, or kilograms for weighted products (may be fractional). */
  qty: z.number().positive().max(1000),
});
export type BasketItemInput = z.infer<typeof BasketItemInputSchema>;

/**
 * How the stores are ordered. cheapest = lowest basket total first (distance breaks ties); nearest = shortest distance first (total
 * breaks ties); balanced = the combined score (total + travel cost weighted by distanceWeight + reliability penalty). Whatever the
 * mode, stores that carry the whole basket always come before stores with missing items.
 */
export const RankingModeSchema = z.enum(['cheapest', 'nearest', 'balanced']);
export type RankingMode = z.infer<typeof RankingModeSchema>;

export const PreferencesSchema = z.object({
  /** Loyalty club ids the user is a member of. Club prices apply ONLY for these. */
  clubs: z.array(z.string()).max(50).default([]),
  /** How the stores are ordered (default cheapest). */
  rankingMode: RankingModeSchema.default('cheapest'),
  /** balanced mode only: 0 = only price matters, 1 = distance matters most. 0.5 = neutral (config baseline). */
  distanceWeight: z.number().min(0).max(1).default(0.5),
  /**
   * Also compare stores whose location is unknown (no coordinates, address or city in the source). Only stores of a chain that has a
   * branch inside the radius are considered; they are returned separately in `unlocatedOptions`, ranked by price only.
   */
  includeUnlocated: z.boolean().default(false),
  /**
   * A price borrowed from another branch that is more than this many times what the stores themselves charge for the product counts
   * as missing. Omitted = the server's default. The allowed range is configured on the server (GET /v1/settings) and checked there.
   */
  borrowedPriceRatio: z.number().positive().max(1000).optional(),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

export const CompareRequestSchema = z.object({
  items: z.array(BasketItemInputSchema).min(1).max(100),
  location: LatLngSchema,
  radiusKm: z.number().min(0.5).max(50).default(5),
  preferences: PreferencesSchema.default({}),
  topN: z.number().int().min(1).max(20).default(5),
});
export type CompareRequest = z.infer<typeof CompareRequestSchema>;
export type CompareRequestInput = z.input<typeof CompareRequestSchema>;

/* ------------------------------ response ----------------------------- */

export const AppliedPromoSchema = z.object({
  promoId: z.string(),
  label: z.string(),
  scope: z.enum(['item', 'basket']),
  /** Total shekels saved by this promo (across all items it touched). */
  savings: z.number(),
  clubOnly: z.boolean(),
  /** How many units it covered (item promos only). */
  units: z.number().nullable(),
});
export type AppliedPromo = z.infer<typeof AppliedPromoSchema>;

/** What a store actually sells when its price was matched BY NAME (PriceIL fallback "name"). */
export const ItemMatchSchema = z.object({
  /** Name of the matched product at this store. */
  name: z.string(),
  /** Pack size of the matched product (parsed from its name), if known. */
  size: z.object({ value: z.number(), unit: z.enum(['kg', 'l', 'unit']) }).nullable(),
  /** Pack size of the product the user asked for, if known. */
  requestedSize: z.object({ value: z.number(), unit: z.enum(['kg', 'l', 'unit']) }).nullable(),
  /** same / different (price normalized by unit price) / incomparable (e.g. grams vs units) / unknown (a size is missing). */
  sizeStatus: z.enum(['same', 'different', 'incomparable', 'unknown']),
  /** The matched product's shelf price, per unit. `unitPrice` of the line is this price normalized to the requested size when sizeStatus is different. */
  listedPrice: z.number(),
});
export type ItemMatch = z.infer<typeof ItemMatchSchema>;

export const CompareItemSchema = z.object({
  productId: z.string(),
  nameHe: z.string(),
  qty: z.number(),
  unitPrice: z.number(),
  /** qty × unitPrice, before promotions. */
  regularTotal: z.number(),
  /** After the promotions attributed to this line. */
  finalTotal: z.number(),
  appliedPromos: z.array(AppliedPromoSchema),
  /** When the source last updated this price (ISO-8601). */
  priceUpdatedAt: z.string(),
  /** True when older than the server's staleness threshold. */
  isStale: z.boolean(),
  /** How reliable the price is: exact = this store's own price for the matched barcode; name = matched by name; chain = borrowed from another branch of the same chain. */
  priceSource: z.enum(['exact', 'name', 'chain']).default('exact'),
  /** Present when priceSource is name: the product the store actually matched, so the user sees what they would buy. */
  match: ItemMatchSchema.nullable().default(null),
  /** The promotion that saved most on this line (public or club), or null. */
  promo: z.object({ label: z.string(), clubOnly: z.boolean() }).nullable().default(null),
  /** Effective unit price when a club-only promotion applies to this line (finalTotal / qty), else null. */
  clubPrice: z.number().nullable().default(null),
  /** When that promotion ends (ISO-8601), or null. */
  promoEndsAt: z.string().nullable().default(null),
});
export type CompareItem = z.infer<typeof CompareItemSchema>;


export const ScoreBreakdownSchema = z.object({
  finalTotal: z.number(),
  distanceCost: z.number(),
  /** Small penalty for prices borrowed from another branch / matched by name (config). */
  reliabilityPenalty: z.number().default(0),
  /** Echo of the parameters used, for transparency. */
  roundTripKm: z.number(),
  costPerKm: z.number(),
  effectiveDistanceWeight: z.number(),
});

export const CompareOptionSchema = z.object({
  rank: z.number().int(),
  store: z.object({
    id: z.string(),
    chainId: z.string(),
    chainName: z.string(),
    name: z.string(),
    address: z.string(),
    city: z.string(),
    location: LatLngSchema,
    /** exact = from the source, address = geocoded street address, city = city centre (approximate), manual = fixed by hand */
    locationPrecision: z.enum(['exact', 'address', 'city', 'manual']).default('exact'),
  }),
  /** One-way distance in km. */
  distanceKm: z.number(),
  items: z.array(CompareItemSchema),
  /** Every promo applied in this basket (item + basket level), deduplicated. */
  appliedPromos: z.array(AppliedPromoSchema),
  /** Sum of regular prices of the available items (VAT included). */
  subtotal: z.number(),
  /** subtotal − finalTotal. */
  savings: z.number(),
  /** Portion of `savings` that came from club-only promos. */
  clubSavings: z.number(),
  finalTotal: z.number(),
  score: z.number(),
  scoreBreakdown: ScoreBreakdownSchema,
  staleItemCount: z.number().int(),
  /** Lines whose price was matched by name or borrowed from another branch. */
  unreliableItemCount: z.number().int().default(0),
  /** false when the promo optimiser hit its search bound: totals are valid but promo assignment may be sub-optimal. */
  optimal: z.boolean(),
  explanation: z.string(),
  /**
   * true = the store carries every basket item. false = some are missing (listed in missingItems): such a store is listed only after
   * every full-basket store, and its finalTotal covers the available items only, so it is never compared as if it were a full basket.
   */
  complete: z.boolean(),
  /** basket items this store does not carry (empty when complete) */
  missingItems: z.array(z.object({ productId: z.string(), nameHe: z.string() })),
  /** how many basket items were compared (M in "N of M items not available") */
  basketItemCount: z.number().int(),
  /**
   * This store next to the others in the list. totalDiff = its total minus the cheapest store's total, computed over the items both
   * carry when either of them is partial (sameItemsOnly). distanceDiffKm = its distance minus the nearest store's (null when either
   * location is approximate or unknown).
   */
  relative: z.object({ totalDiff: z.number(), sameItemsOnly: z.boolean(), distanceDiffKm: z.number().nullable() }),
  /** the same as one Hebrew line, e.g. "+₪12 מהזול ביותר · +3 ק״מ מהקרוב ביותר" */
  comparisonLine: z.string(),
  /**
   * The store's promotions: current = applied from a file within the age limit (or demo data); not_current = the chain's promotions
   * are read but this store has no current file (or the chain's last run failed), so regular prices are shown; none = no promotion
   * data for this chain. publishedAt: when the chain published the file applied.
   */
  promoData: z.object({ state: z.enum(['current', 'not_current', 'none']), publishedAt: z.string().nullable() }).default({ state: 'none', publishedAt: null }),
  /**
   * Where the store's regular prices came from: files = the chain's own price-transparency file (Phase 11); priceil = the external
   * price source; null = demo data. Products PriceIL knows only as a group are priced through PriceIL even at a files store.
   */
  priceSource: z.enum(['files', 'priceil']).nullable().default(null),
  /** when the chain published the price file applied (priceSource files only, else null) */
  pricesPublishedAt: z.string().nullable().default(null),
});
export type CompareOption =z.infer<typeof CompareOptionSchema>;

/**
 * A store whose location is unknown (the source gives no coordinates, address or city). Returned only when the user asked for such
 * stores, in a separate list ranked by price only: there is no distance, no travel cost and no map position.
 */
export const UnlocatedOptionSchema = CompareOptionSchema.extend({
  store: CompareOptionSchema.shape.store.extend({ location: z.null(), locationPrecision: z.literal('unknown') }),
  distanceKm: z.null(),
});
export type UnlocatedOption = z.infer<typeof UnlocatedOptionSchema>;

export const CompareMetaSchema = z.object({
  generatedAt: z.string(),
  currency: z.literal('ILS'),
  vatIncluded: z.literal(true),
  /** price source name (mock | priceil) */
  provider: z.string().default('mock'),
  /** false when the source has no promotion / club data: totals are regular shelf prices. */
  promotionsIncluded: z.boolean().default(true),
  /** true when some store locations are approximate (city level), so distances are too. */
  approximateLocations: z.boolean().default(false),
  /** true while the store list is still being loaded for the first time: an empty result then means "not ready", not "no stores". */
  storesLoading: z.boolean().default(false),
  /** true while street addresses of stores are still being geocoded in the background (distances may improve). */
  locationsRefining: z.boolean().default(false),
  candidateStores: z.number().int(),
  evaluatedStores: z.number().int(),
  noStoresInRange: z.boolean(),
  staleAfterHours: z.number(),
  failedChains: z.array(z.object({ chainId: z.string(), reason: z.string() })),
  unknownProductIds: z.array(z.string()),
  /** Basket products that NO candidate store carries: left out of the comparison for every store. */
  notFoundNearby: z.array(z.object({ productId: z.string(), nameHe: z.string() })).default([]),
  /**
   * Stores that carry the WHOLE basket come first (the user buys at one store); stores with missing items are listed after them only
   * when partialStoresShown, never mixed in. excludedIncomplete = checked stores that lack some item (listed separately or left out).
   * blockers: for each item some checked store lacks, in how many of the checked stores it is missing.
   */
  fullBasket: z
    .object({
      candidateStores: z.number().int(),
      checkedStores: z.number().int(),
      completeStores: z.number().int(),
      excludedIncomplete: z.number().int(),
      blockers: z.array(z.object({ productId: z.string(), nameHe: z.string(), missingInStores: z.number().int(), checkedStores: z.number().int() })),
    })
    .default({ candidateStores: 0, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] }),
  /**
   * Filled when no store is in range: where the nearest store anywhere is and which cities the store data covers, so a client can
   * say WHY there is nothing (demo data that covers a few cities only, a radius that is too small, ...). Empty otherwise.
   */
  coverage: z
    .object({
      totalStores: z.number().int(),
      nearestStoreKm: z.number().nullable(),
      nearestStoreCity: z.string().nullable(),
      cities: z.array(z.string()),
    })
    .default({ totalStores: 0, nearestStoreKm: null, nearestStoreCity: null, cities: [] }),
  /**
   * Stores with no known location: requested = the user asked for them; candidates = such stores of the chains in range;
   * checked = priced (at most the server's limit); complete = carry the whole basket (listed in unlocatedOptions).
   */
  unlocatedStores: z
    .object({ requested: z.boolean(), candidates: z.number().int(), checked: z.number().int(), complete: z.number().int() })
    .default({ requested: false, candidates: 0, checked: 0, complete: 0 }),
  /** The borrowed-price ratio this comparison used (the user's choice or the server default; 0 = off). */
  borrowedPriceRatio: z.number().default(0),
  /**
   * Loyalty-club data of the chains in range: a club changes prices only at chains with clubData (and only for members). demo: the
   * clubs and promotions are demo data.
   */
  clubs: z.object({ demo: z.boolean(), chains: z.array(ChainClubSchema) }).default({ demo: false, chains: [] }),
  /** The ranking mode this comparison used. */
  rankingMode: RankingModeSchema.default('cheapest'),
  /** true when stores with missing items are listed, after every full-basket store (server setting SHOW_PARTIAL_STORES). */
  partialStoresShown: z.boolean().default(false),
  /** Calls made to the price source for this comparison: the nationwide compare, per-store breakdowns, product lookups (cache hits count as calls); networkRequests = real HTTP requests incl. retries. */
  sourceCalls: z.object({ compare: z.number().int(), totals: z.number().int(), productDetails: z.number().int(), networkRequests: z.number().int() }).default({ compare: 0, totals: 0, productDetails: 0, networkRequests: 0 }),
  /**
   * Which path answered (Phase 11 Layer 3): fast = local data only, no call to the price source while answering (stores not known
   * locally are fetched in the background and the answer is partial); classic = the path that may ask the price source.
   */
  engine: z.enum(['fast', 'classic']).default('classic'),
  /** age in ms of the in-memory area snapshot the fast path read (null: no snapshot, e.g. the classic path or a cold area) */
  snapshotAgeMs: z.number().nullable().default(null),
});
export type CompareMeta = z.infer<typeof CompareMetaSchema>;

export const CompareResponseSchema = z.object({
  /** Ranked best-first. Each option is exactly ONE store. */
  options: z.array(CompareOptionSchema),
  /** Stores with no known location (only when preferences.includeUnlocated): ranked by price only, never mixed into `options`. */
  unlocatedOptions: z.array(UnlocatedOptionSchema).default([]),
  meta: CompareMetaSchema,
  /**
   * true when the server's time budget for this comparison ran out before every store it wanted to price had answered: `options`
   * then hold only the stores priced so far. The unanswered requests keep running and fill the cache, so asking again soon is faster.
   */
  partial: z.boolean().default(false),
  /** ids of the stores whose prices were still being fetched when the budget ran out (empty unless `partial`). */
  pending: z.array(z.string()).default([]),
});
export type CompareResponse = z.infer<typeof CompareResponseSchema>;

/**
 * Strict check of a compare response (used by the API before sending and by clients before rendering): it must match the schema AND
 * contain every field of the meta object and of every option / item explicitly. The schema alone is not enough, because fields with
 * defaults would otherwise be silently filled in and a response from an older or buggy server would look valid.
 */
export function validateCompareResponse(raw: unknown): { ok: true; data: CompareResponse } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const parsed = CompareResponseSchema.safeParse(raw);
  if (!parsed.success) for (const i of parsed.error.issues.slice(0, 5)) problems.push(`${i.path.join('.') || '(root)'}: ${i.message}`);
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const meta = obj && obj.meta && typeof obj.meta === 'object' ? (obj.meta as Record<string, unknown>) : null;
  if (!obj) problems.push('(root): not an object');
  else if (!meta) problems.push('meta: missing');
  else for (const k of Object.keys(CompareMetaSchema.shape)) if (!(k in meta)) problems.push(`meta.${k}: missing`);
  if (obj) for (const k of ['unlocatedOptions', 'partial', 'pending']) if (!(k in obj)) problems.push(`${k}: missing`);
  for (const list of ['options', 'unlocatedOptions'] as const) {
    if (!obj || !Array.isArray(obj[list])) continue;
    (obj[list] as unknown[]).slice(0, 20).forEach((o, i) => {
      const opt = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
      for (const k of Object.keys(CompareOptionSchema.shape)) if (!(k in opt)) problems.push(`${list}.${i}.${k}: missing`);
      const items = Array.isArray(opt.items) ? opt.items : [];
      items.slice(0, 50).forEach((it, j) => {
        const row = it && typeof it === 'object' ? (it as Record<string, unknown>) : {};
        for (const k of Object.keys(CompareItemSchema.shape)) if (!(k in row)) problems.push(`${list}.${i}.items.${j}.${k}: missing`);
      });
    });
  }
  if (problems.length || !parsed.success) return { ok: false, problems: problems.slice(0, 12) };
  return { ok: true, data: parsed.data };
}
