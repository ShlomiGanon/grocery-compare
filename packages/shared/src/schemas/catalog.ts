import { z } from 'zod';

export const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLngSchema>;

export const UnitSchema = z.enum(['kg', 'l', 'unit']);
export type Unit = z.infer<typeof UnitSchema>;

/**
 * Canonical product.
 * `id` is the INTERNAL canonical product id:
 *   - with barcode:    "gtin:<digits>"
 *   - without barcode (weighted produce, bakery, deli): "can:<category>:<normalized-name>:<unit>"
 * Chains' own item codes are mapped onto this id by the server (see api/providers/normalize).
 */
export const ProductSchema = z.object({
  id: z.string(),
  gtin: z.string().regex(/^\d{8,14}$/).nullable(),
  nameHe: z.string(),
  brand: z.string().nullable(),
  category: z.string(),
  size: z.object({ value: z.number().positive(), unit: UnitSchema }).nullable(),
  /** Sold by weight (price is per kg, quantity may be fractional). */
  isWeighted: z.boolean(),
});
export type Product = z.infer<typeof ProductSchema>;

export const ProductSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export const ProductSearchResponseSchema = z.object({ items: z.array(ProductSchema) });
export type ProductSearchResponse = z.infer<typeof ProductSearchResponseSchema>;

export const ClubSchema = z.object({
  id: z.string(),
  chainId: z.string(),
  nameHe: z.string(),
});
export type Club = z.infer<typeof ClubSchema>;
/** whether the price source supplies a chain's loyalty-club prices (docs/CLUBS_DATA.md); without it a club never changes a price there */
export const ChainClubSchema = z.object({
  chainId: z.string(),
  chainName: z.string(),
  clubData: z.boolean(),
  /** club-only promotions the source holds for this chain now, when the source can count them (absent otherwise) */
  clubDeals: z.number().int().min(0).optional(),
});
export type ChainClub = z.infer<typeof ChainClubSchema>;
export const ClubsResponseSchema = z.object({
  /** the clubs a user can choose: only clubs of chains with club data */
  items: z.array(ClubSchema),
  /** every chain with stores and whether it has club data */
  chains: z.array(ChainClubSchema),
  /** demo mode: the clubs and promotions are made-up data */
  demo: z.boolean(),
});
export type ClubsResponse = z.infer<typeof ClubsResponseSchema>;

export const StoreSchema = z.object({
  id: z.string(),
  chainId: z.string(),
  chainName: z.string(),
  name: z.string(),
  address: z.string(),
  city: z.string(),
  location: LatLngSchema,
});
export type Store = z.infer<typeof StoreSchema>;

export const StoresNearQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(5),
});
export const StoresNearResponseSchema = z.object({
  items: z.array(StoreSchema.extend({ distanceKm: z.number() })),
});

export const GeocodeQuerySchema = z.object({ q: z.string().trim().min(2).max(200) });
export const GeocodeResultSchema = z.object({
  label: z.string(),
  location: LatLngSchema,
});
export const GeocodeResponseSchema = z.object({ items: z.array(GeocodeResultSchema) });
export type GeocodeResult = z.infer<typeof GeocodeResultSchema>;

/** Client-visible settings and the ranges a user may choose from (all configured on the server, from its environment). */
export const SettingsResponseSchema = z.object({
  borrowedPriceRatio: z.object({
    /** used when the user has not chosen a value; 0 = the check is off */
    default: z.number(),
    min: z.number(),
    max: z.number(),
  }),
  unlocatedStores: z.object({ maxPerComparison: z.number().int() }),
  /** the server answers a comparison within about budgetMs (partial results when it runs out); clients size their timeout from it */
  compare: z.object({
    budgetMs: z.number().int(),
    /** true when prices are fetched live (real data): GET /v1/compare/stream then shows stores as they arrive */
    streaming: z.boolean().default(false),
    /** stores with missing items are listed after every full-basket store (SHOW_PARTIAL_STORES) */
    showPartialStores: z.boolean().default(true),
    /** the ranking modes a comparison accepts (preferences.rankingMode) and the default one */
    rankingModes: z.array(z.enum(['cheapest', 'nearest', 'balanced'])).default(['cheapest', 'nearest', 'balanced']),
    defaultRankingMode: z.enum(['cheapest', 'nearest', 'balanced']).default('cheapest'),
  }),
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;
