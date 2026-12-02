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
  ClubsResponse,
  ChainClub,
  RankingMode,
  MeResponse,
  AreaPrepareResponse,
  SampleBasketResponse,
  SavedLocation,
} from '@grocery/shared';

import type { Club, GeocodeResult, Product } from '@grocery/shared';
export type GeocodeResponse = { items: GeocodeResult[] };
export type ProductSearchResponse = { items: Product[] };
