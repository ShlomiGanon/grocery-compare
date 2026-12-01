import { Redis } from 'ioredis';

/** Minimal cache port. Redis in production, in-memory fallback for tests / no REDIS_URL. */
export interface Cache {
  getMany(keys: string[]): Promise<Array<string | null>>;
  setMany(entries: Array<[key: string, value: string]>, ttlSeconds: number): Promise<void>;
  close(): Promise<void>;
}

/**
 * Version of everything this app stores in the cache (upstream PriceIL responses, per-chain prices and promotions). EVERY cache key is
 * prefixed with it, so entries written by an older version of the code are never read after a change. BUMP IT whenever the shape or
 * the meaning of a cached value changes (e.g. a new field a reader depends on, a different unit, a different key layout).
 */
export const CACHE_SCHEMA_VERSION = 2;
export const versionedKey = (key: string, version = CACHE_SCHEMA_VERSION) => `v${version}:${key}`;

/**
 * In-process LRU cache with per-entry TTL, same interface as the Redis cache. Used whenever
 * REDIS_URL is not set, so the system runs with no external services. Not shared between processes.
 */
export class LruCache implements Cache {
  private m: Map<string, { v: string; exp: number }>;
  constructor(
    private maxEntries = 50_000,
    private now: () => number = Date.now,
    private version = CACHE_SCHEMA_VERSION,
    /** shared backing map (tests: two versions over the same store) */
    store?: Map<string, { v: string; exp: number }>,
  ) {
    this.m = store ?? new Map();
  }
  get size() {
    return this.m.size;
  }
  async getMany(keys: string[]) {
    const now = this.now();
    return keys.map((key) => {
      const k = versionedKey(key, this.version);
      const e = this.m.get(k);
      if (!e) return null;
      if (e.exp <= now) {
        this.m.delete(k);
        return null;
      }
      this.m.delete(k); // re-insert = mark as most recently used
      this.m.set(k, e);
      return e.v;
    });
  }
  async setMany(entries: Array<[string, string]>, ttl: number) {
    const exp = this.now() + ttl * 1000;
    for (const [key, v] of entries) {
      const k = versionedKey(key, this.version);
      this.m.delete(k);
      this.m.set(k, { v, exp });
    }
    while (this.m.size > this.maxEntries) this.m.delete(this.m.keys().next().value as string); // evict least recently used
  }
  async close() {
    this.m.clear();
  }
}

export class RedisCache implements Cache {
  private r: Redis;
  constructor(
    url: string,
    private version = CACHE_SCHEMA_VERSION,
  ) {
    this.r = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
    this.r.on('error', () => {}); // errors are handled per call; cache failures must never fail a request
  }
  async getMany(keys: string[]) {
    if (!keys.length) return [];
    try {
      return await this.r.mget(...keys.map((k) => versionedKey(k, this.version)));
    } catch {
      return keys.map(() => null);
    }
  }
  async setMany(entries: Array<[string, string]>, ttl: number) {
    if (!entries.length) return;
    try {
      const p = this.r.pipeline();
      for (const [k, v] of entries) p.set(versionedKey(k, this.version), v, 'EX', ttl);
      await p.exec();
    } catch {
      /* ignore */
    }
  }
  async close() {
    this.r.disconnect();
  }
}

/** Redis when REDIS_URL is set (redis:// or rediss:// for TLS), otherwise the in-memory LRU. */
export function createCache(redisUrl?: string, lruMaxEntries?: number): Cache {
  return redisUrl ? new RedisCache(redisUrl) : new LruCache(lruMaxEntries);
}
