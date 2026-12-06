// Type-only re-exports of the shared DTOs (erased at compile time => portable to the web app and the Expo app).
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

import type { GeocodeResult, Product } from '@grocery/shared';
export type GeocodeResponse = { items: GeocodeResult[] };
export type ProductSearchResponse = { items: Product[] };
