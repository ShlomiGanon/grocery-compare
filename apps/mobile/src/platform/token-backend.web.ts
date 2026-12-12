import type { SecureStoreLike } from './token-store';

/**
 * In a browser there is no secure storage (expo-secure-store is empty on web), so the token is kept in localStorage, as the web
 * app does. Metro picks this file over token-backend.ts for the web platform only.
 */
export const tokenBackend: SecureStoreLike = {
  async getItemAsync(key) {
    return globalThis.localStorage?.getItem(key) ?? null;
  },
  async setItemAsync(key, value) {
    globalThis.localStorage?.setItem(key, value);
  },
  async deleteItemAsync(key) {
    globalThis.localStorage?.removeItem(key);
  },
};
