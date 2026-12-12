import { describe, expect, it } from 'vitest';
import { DEFAULTS, RESULT_VERSION, fingerprint, type Persisted } from '@grocery/client';
import { apiBaseUrl } from './config';
import { savedState, STATE_KEY, type KeyValueLike } from './saved-state';
import { secureTokenStore, TOKEN_KEY, type SecureStoreLike } from './token-store';

function memoryKv(init: Record<string, string> = {}, fail: Partial<Record<'get' | 'set' | 'remove', boolean>> = {}) {
  const m = new Map(Object.entries(init));
  const kv: KeyValueLike = {
    getItem: async (k) => { if (fail.get) throw new Error('read'); return m.get(k) ?? null; },
    setItem: async (k, v) => { if (fail.set) throw new Error('write'); m.set(k, v); },
    removeItem: async (k) => { if (fail.remove) throw new Error('remove'); m.delete(k); },
  };
  return { kv, m };
}

function memorySecure(fail = false) {
  const m = new Map<string, string>();
  let reads = 0;
  const s: SecureStoreLike = {
    getItemAsync: async (k) => { reads++; if (fail) throw new Error('keychain'); return m.get(k) ?? null; },
    setItemAsync: async (k, v) => { m.set(k, v); },
    deleteItemAsync: async (k) => { m.delete(k); },
  };
  return { s, m, reads: () => reads };
}

describe('API address', () => {
  it('takes an http(s) address and drops trailing slashes', () => {
    expect(apiBaseUrl('http://192.168.1.20:4000/')).toBe('http://192.168.1.20:4000');
    expect(apiBaseUrl(' https://api.example.test ')).toBe('https://api.example.test');
  });
  it('refuses a missing value, a bad URL, another scheme and a /v1 suffix, with the reason', () => {
    expect(() => apiBaseUrl(undefined)).toThrow(/not set/);
    expect(() => apiBaseUrl('  ')).toThrow(/not set/);
    expect(() => apiBaseUrl('not a url')).toThrow(/not a valid URL/);
    expect(() => apiBaseUrl('ftp://x.test')).toThrow(/http or https/);
    expect(() => apiBaseUrl('http://x.test:4000/v1/')).toThrow(/must not end with \/v1/);
  });
});

describe('token in secure storage', () => {
  it('saves, reads once and clears the token under the web key', async () => {
    const { s, m, reads } = memorySecure();
    const t = secureTokenStore(s);
    expect(await t.get()).toBeNull();
    await t.set('abc');
    expect(m.get(TOKEN_KEY)).toBe('abc');
    expect(await t.get()).toBe('abc');
    expect(reads()).toBe(1);
    await t.set(null);
    expect(m.has(TOKEN_KEY)).toBe(false);
    expect(await t.get()).toBeNull();
  });
  it('an unreadable store counts as no token', async () => {
    expect(await secureTokenStore(memorySecure(true).s).get()).toBeNull();
  });
});

describe('saved state (offline: the last result and the basket)', () => {
  const state: Persisted = { ...DEFAULTS, basket: [{ productId: 'p1', nameHe: 'חלב', qty: 2 }], radiusKm: 3 };

  it('a first launch gives the defaults', async () => {
    expect(await savedState(memoryKv().kv).load()).toEqual({ state: DEFAULTS, discardedLast: false });
  });
  it('round-trips the basket and preferences in the web format', async () => {
    const { kv, m } = memoryKv();
    const saved = savedState(kv);
    expect(await saved.save(state)).toBe(true);
    expect(JSON.parse(m.get(STATE_KEY)!)).toMatchObject({ basket: [{ productId: 'p1', qty: 2 }], radiusKm: 3, lastFingerprint: null });
    const r = await saved.load();
    expect(r.discardedLast).toBe(false);
    expect(r.state).toMatchObject({ basket: [{ productId: 'p1', qty: 2 }], radiusKm: 3 });
  });
  it('drops a saved result from another app version and keeps the basket', async () => {
    const last = { stores: [] } as unknown as NonNullable<Persisted['last']>;
    const raw = JSON.stringify({ ...state, last, lastVersion: RESULT_VERSION - 1, lastFingerprint: fingerprint(JSON.stringify(last)) });
    const r = await savedState(memoryKv({ [STATE_KEY]: raw }).kv).load();
    expect(r.discardedLast).toBe(true);
    expect(r.state.last).toBeNull();
    expect(r.state.basket).toHaveLength(1);
  });
  it('unreadable saved state is removed and gives the defaults', async () => {
    const { kv, m } = memoryKv({ [STATE_KEY]: '{not json' });
    expect(await savedState(kv).load()).toEqual({ state: DEFAULTS, discardedLast: false });
    expect(m.has(STATE_KEY)).toBe(false);
  });
  it('storage that fails never throws', async () => {
    expect(await savedState(memoryKv({}, { get: true }).kv).load()).toEqual({ state: DEFAULTS, discardedLast: false });
    expect(await savedState(memoryKv({}, { set: true }).kv).save(state)).toBe(false);
  });
});
