import * as SecureStore from 'expo-secure-store';
import type { SecureStoreLike } from './token-store';

/** where the token is kept: the device's secure storage (Keychain / Keystore); the web build uses token-backend.web.ts */
export const tokenBackend: SecureStoreLike = SecureStore;
