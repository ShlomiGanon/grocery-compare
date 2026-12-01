import { z } from 'zod';
import { BasketItemInputSchema, PreferencesSchema } from './compare';

export const AuthTokenResponseSchema = z.object({
  token: z.string(),
  user: z.object({
    id: z.string(),
    email: z.string().email().nullable(),
    isAnonymous: z.boolean(),
  }),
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

export const UserPreferencesSchema = PreferencesSchema.extend({
  radiusKm: z.number().min(0.5).max(50).default(5),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});
