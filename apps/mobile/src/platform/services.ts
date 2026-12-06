import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createApiClient } from '@grocery/client';
import { apiBaseUrl } from './config';
import { savedState } from './saved-state';
import { secureTokenStore } from './token-store';

/**
 * The phone app's services, built once at launch: the API client over the shared framework-free client (anonymous token on first
 * use, as on the web), the token in secure storage, and the saved state in AsyncStorage. Screens use only these.
 */
export function createMobileServices(apiUrl: string | undefined = process.env.EXPO_PUBLIC_API_URL) {
  const tokens = secureTokenStore(SecureStore);
  return {
    api: createApiClient({ baseUrl: apiBaseUrl(apiUrl), tokens }),
    tokens,
    saved: savedState(AsyncStorage),
  };
}
export type MobileServices = ReturnType<typeof createMobileServices>;
