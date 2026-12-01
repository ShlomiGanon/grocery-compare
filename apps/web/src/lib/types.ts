// Type-only re-exports of the shared DTOs (erased at compile time => portable).
export type {
  AuthTokenResponse,
  Club,
  CompareOption,
  CompareRequestInput,
  CompareResponse,
  Credentials,
  GeocodeResult,
  Product,
  SavedBasket,
  SavedBasketInput,
  UserPreferences,
  AppliedPromo,
  SettingsResponse,
  UnlocatedOption,
} from '@grocery/shared';

import type { Club, GeocodeResult, Product } from '@grocery/shared';
export type ClubsResponse = { items: Club[] };
export type GeocodeResponse = { items: GeocodeResult[] };
export type ProductSearchResponse = { items: Product[] };
