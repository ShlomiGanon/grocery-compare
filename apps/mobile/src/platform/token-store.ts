import type { TokenStore } from '@grocery/client';

/** the part of expo-secure-store the token store uses (the module itself in the app, a fake in tests) */
export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/** secure-store keys allow only letters, digits, ".", "-" and "_"; the web app's localStorage key is gc_token */
export const TOKEN_KEY = 'gc_token';

/**
 * The bearer token in the device's secure storage (Keychain on iPhone, Keystore-backed on Android), read once and kept in memory.
 * A store that cannot be read counts as no token: the client then asks for a new anonymous one (POST /v1/auth/anonymous).
 */
export function secureTokenStore(store: SecureStoreLike, key = TOKEN_KEY): TokenStore {
  let cached: string | null | undefined;
  return {
    async get() {
      if (cached !== undefined) return cached;
      try {
        cached = await store.getItemAsync(key);
      } catch {
        cached = null;
      }
      return cached;
    },
    async set(token) {
      cached = token;
      if (token) await store.setItemAsync(key, token);
      else await store.deleteItemAsync(key);
    },
  };
}
