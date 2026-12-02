import { z } from 'zod';
import { BasketItemInputSchema, PreferencesSchema } from './compare';
import { LatLngSchema } from './catalog';

export const AuthTokenResponseSchema = z.object({
  token: z.string(),
  user: z.object({
    id: z.string(),
    email: z.string().email().nullable(),
    isAnonymous: z.boolean(),
  }),
  /** login only: what was carried over from the anonymous account whose token came with the request (absent = nothing to merge) */
  merged: z.object({ baskets: z.number().int(), preferences: z.boolean() }).optional(),
});
export type AuthTokenResponse = z.infer<typeof AuthTokenResponseSchema>;

export const CredentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});
export type Credentials = z.infer<typeof CredentialsSchema>;

/** Basket as stored server-side (name snapshot kept so lists render without a catalog lookup). */
export const SavedBasketItemSchema = BasketItemInputSchema.extend({ nameHe: z.string().max(200) });
export const SavedBasketInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  items: z.array(SavedBasketItemSchema).max(100),
});
export const SavedBasketSchema = SavedBasketInputSchema.extend({
  id: z.string(),
  updatedAt: z.string(),
});
export type SavedBasket = z.infer<typeof SavedBasketSchema>;
export type SavedBasketInput = z.infer<typeof SavedBasketInputSchema>;
export const SavedBasketsResponseSchema = z.object({ items: z.array(SavedBasketSchema) });

/** a place the user compared from: coordinates, the label they chose it by, and the area name the server resolved for it */
export const SavedLocationSchema = LatLngSchema.extend({
  label: z.string().trim().min(1).max(300),
  /** the town the nearest stores are in (POST /v1/areas/prepare); null when unknown */
  area: z.string().max(100).nullable().default(null),
});
export type SavedLocation = z.infer<typeof SavedLocationSchema>;

export const UserPreferencesSchema = PreferencesSchema.extend({
  radiusKm: z.number().min(0.5).max(50).default(5),
  /** where the last comparison was made from; null = never chosen */
  lastLocation: SavedLocationSchema.nullable().default(null),
  /** the last 3 places, newest first (the first is lastLocation) */
  recentLocations: z.array(SavedLocationSchema).max(3).default([]),
  /** set by the server on every save; absent = this account never saved preferences */
  savedAt: z.string().optional(),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const MeResponseSchema = z.object({ id: z.string(), email: z.string().email().nullable(), isAnonymous: z.boolean() });
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** POST /v1/areas/prepare: the user set a location */
export const AreaPrepareRequestSchema = z.object({
  location: LatLngSchema,
  radiusKm: z.number().min(0.5).max(50).default(5),
  /** the basket the user is about to compare (its prices are queued first); empty = the popular baskets only */
  productIds: z.array(z.string().max(100)).max(100).default([]),
});
export const AreaPrepareResponseSchema = z.object({
  /** the town of the nearest stores, for the location bar; null when no store is within 15 km */
  area: z.string().nullable(),
  /** price fetches queued at background priority for this area (0 with demo data, where nothing needs fetching) */
  prewarm: z.object({ enabled: z.boolean(), queued: z.number().int() }),
});
export type AreaPrepareResponse = z.infer<typeof AreaPrepareResponseSchema>;

/** GET /v1/baskets/sample: a starter basket for a new user, resolved against the active price source */
export const SampleBasketResponseSchema = z.object({ items: z.array(SavedBasketItemSchema) });
export type SampleBasketResponse = z.infer<typeof SampleBasketResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
