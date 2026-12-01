import { describe, expect, it } from 'vitest';
import { createCache, LruCache } from './cache';

describe('LruCache (same interface as Redis, TTL in seconds)', () => {
  it('stores, reads and reports misses in key order', async () => {
    const c = new LruCache();
    await c.setMany([['a', '1'], ['b', '2']], 60);
    expect(await c.getMany(['b', 'x', 'a'])).toEqual(['2', null, '1']);
  });
  it('expires entries after the TTL', async () => {
    let now = 1_000_000;
    const c = new LruCache(10, () => now);
    await c.setMany([['a', '1']], 30);
    now += 29_999;
    expect(await c.getMany(['a'])).toEqual(['1']);
    now += 2;
    expect(await c.getMany(['a'])).toEqual([null]);
    expect(c.size).toBe(0);
  });
  it('evicts the least recently used entry when full; reads refresh recency', async () => {
    const c = new LruCache(3);
    await c.setMany([['a', '1'], ['b', '2'], ['c', '3']], 60);
    await c.getMany(['a']); // a is now most recent; b is oldest
    await c.setMany([['d', '4']], 60);
    expect(await c.getMany(['a', 'b', 'c', 'd'])).toEqual(['1', null, '3', '4']);
    expect(c.size).toBe(3);
  });
  it('overwriting refreshes value and TTL', async () => {
    let now = 0;
    const c = new LruCache(5, () => now);
    await c.setMany([['a', 'old']], 10);
    now = 9_000;
    await c.setMany([['a', 'new']], 10);
    now = 15_000;
    expect(await c.getMany(['a'])).toEqual(['new']);
  });
  it('createCache: LRU without REDIS_URL, Redis with it (never connects here)', async () => {
    expect(createCache(undefined)).toBeInstanceOf(LruCache);
    expect(createCache('')).toBeInstanceOf(LruCache);
    const r = createCache('rediss://default:pw@127.0.0.1:1');
    expect(r).not.toBeInstanceOf(LruCache);
    await r.close();
  });
});

describe('cache schema version', () => {
  it('every key is stored under the current version prefix', async () => {
    const { CACHE_SCHEMA_VERSION, versionedKey } = await import('./cache');
    expect(versionedKey('price:x')).toBe(`v${CACHE_SCHEMA_VERSION}:price:x`);
    const store = new Map();
    const c = new LruCache(100, Date.now, CACHE_SCHEMA_VERSION, store);
    await c.setMany([['a', '1']], 60);
    expect([...store.keys()]).toEqual([`v${CACHE_SCHEMA_VERSION}:a`]);
  });

  it('entries written by an older version of the code are never served after the version is bumped', async () => {
    const store = new Map();
    const old = new LruCache(100, Date.now, 1, store); // what the previous release wrote (same Redis / same store)
    await old.setMany([['priceil:total:704:abc', JSON.stringify({ shape: 'old' })]], 3600);
    expect(await old.getMany(['priceil:total:704:abc'])).toEqual([JSON.stringify({ shape: 'old' })]);
    const current = new LruCache(100, Date.now, 2, store); // the new release reading the same backing store
    expect(await current.getMany(['priceil:total:704:abc'])).toEqual([null]); // a miss: it fetches fresh data in the new shape
    await current.setMany([['priceil:total:704:abc', JSON.stringify({ shape: 'new' })]], 3600);
    expect(await current.getMany(['priceil:total:704:abc'])).toEqual([JSON.stringify({ shape: 'new' })]);
    expect(await old.getMany(['priceil:total:704:abc'])).toEqual([JSON.stringify({ shape: 'old' })]); // old entries are untouched, just unreachable
  });
});
