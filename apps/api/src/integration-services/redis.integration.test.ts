/**
 * Integration tests for the Redis cache path against a REAL Redis. Skipped unless REDIS_URL is set
 * (local, Docker, or hosted: Upstash, Redis Cloud, ElastiCache, ... — `rediss://` URLs work).
 *
 * Isolation: all keys are written under a unique provider name (`test-<random>`), which is part of
 * every cache key, and are deleted afterwards. Other data in the Redis database is not touched.
 */
import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedisCache, versionedKey } from '../cache/cache';
import { PriceDataService } from '../cache/price-data';
import { KyselyProductRegistry } from '../catalog/kysely-registry';
import { freshDb } from '../test/context';
import { MockPriceProvider } from '../providers/mock/mock-provider';
import type { PriceProvider } from '../providers/price-provider';

const url = process.env.REDIS_URL;
const run = `test-${randomBytes(4).toString('hex')}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!url)('Redis cache (real server)', () => {
  let admin: Redis;
  let cache: RedisCache;
  beforeAll(() => {
    admin = new Redis(url!);
    cache = new RedisCache(url!);
  });
  afterAll(async () => {
    const keys = await admin.keys(`*${run}*`);
    if (keys.length) await admin.del(...keys);
    admin.disconnect();
    await cache.close();
  });

  it('getMany/setMany round-trip, missing keys are null, TTL expires', async () => {
    await cache.setMany([[`k1:${run}`, 'a'], [`k2:${run}`, 'b']], 1);
    expect(await cache.getMany([`k1:${run}`, `nope:${run}`, `k2:${run}`])).toEqual(['a', null, 'b']);
    expect(await admin.ttl(versionedKey(`k1:${run}`))).toBeGreaterThan(0); // stored under the schema-versioned key
    await sleep(1300);
    expect(await cache.getMany([`k1:${run}`, `k2:${run}`])).toEqual([null, null]);
    expect(await cache.getMany([])).toEqual([]);
  });

  describe('PriceDataService read-through caching', () => {
    /** wraps the mock so we can count upstream calls and namespace cache keys */
    function counting() {
      const inner = new MockPriceProvider({ now: () => new Date('2026-06-10T10:00:00Z') });
      const calls = { prices: 0, promos: 0 };
      const provider: PriceProvider = {
        name: run,
        listChains: () => inner.listChains(),
        listClubs: () => inner.listClubs(),
        listStores: () => inner.listStores(),
        listCatalog: () => inner.listCatalog(),
        getPrices: (...a) => (calls.prices++, inner.getPrices(...a)),
        getPromotions: (...a) => (calls.promos++, inner.getPromotions(...a)),
      };
      return { provider, calls, inner };
    }

    it('second identical request is served from Redis (no upstream call); data is identical, dates revived', async () => {
      const { provider, calls, inner } = counting();
      const registry = new KyselyProductRegistry(freshDb().db);
      await registry.syncCatalog(await provider.listCatalog());
      const data = new PriceDataService(provider, registry, cache, { prices: 30, promos: 30, products: 30 });
      const store = (await inner.listStores()).find((s) => s.chainId === 'victory')!;
      const ids = (await registry.search('יוגורט', 5)).map((p) => p.id).concat((await registry.search('קוטג', 5)).map((p) => p.id));

      const q1 = await data.getPrices('victory', [store.id], ids);
      const p1 = await data.getPromotions('victory', [store.id], ids);
      expect(calls).toEqual({ prices: 1, promos: 1 });
      const q2 = await data.getPrices('victory', [store.id], ids);
      const p2 = await data.getPromotions('victory', [store.id], ids);
      expect(calls).toEqual({ prices: 1, promos: 1 }); // cache hit
      const norm = (xs: any[]) => JSON.stringify([...xs].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
      expect(norm(q2)).toBe(norm(q1));
      expect(norm(p2)).toBe(norm(p1));
      expect(q2[0].priceUpdatedAt).toBeInstanceOf(Date);
      expect(p2.length).toBeGreaterThan(0);
      expect(p2[0].promo.startsAt).toBeInstanceOf(Date); // revived from JSON
    });

    it('negative-caches items a store does not stock, and only fetches the misses when the basket grows', async () => {
      const { provider, calls, inner } = counting();
      const registry = new KyselyProductRegistry(freshDb().db);
      await registry.syncCatalog(await provider.listCatalog());
      const data = new PriceDataService(provider, registry, cache, { prices: 30, promos: 30, products: 30 });
      const stores = (await inner.listStores()).filter((s) => s.chainId === 'mega').map((s) => s.id);
      const all = (await registry.search('ח', 50)).map((p) => p.id);
      const a = all.slice(0, 5);
      const b = all.slice(0, 8);
      await data.getPrices('mega', stores, a);
      expect(calls.prices).toBe(1);
      await data.getPrices('mega', stores, a);
      expect(calls.prices).toBe(1); // complete hit, including negatively cached gaps
      await data.getPrices('mega', stores, b);
      expect(calls.prices).toBe(2); // only the new products fetched
    });

    it('a failing chain is not cached and does not poison later requests', async () => {
      const { provider, calls } = counting();
      let fail = true;
      const flaky: PriceProvider = { ...provider, getPrices: async (...a) => { if (fail) throw new Error('boom'); return provider.getPrices(...a); } };
      const registry = new KyselyProductRegistry(freshDb().db);
      await registry.syncCatalog(await provider.listCatalog());
      const data = new PriceDataService(flaky, registry, cache, { prices: 30, promos: 30, products: 30 });
      const sid = (await new MockPriceProvider().listStores()).find((s) => s.chainId === 'yochananof')!.id;
      const ids = (await registry.search('חלב', 3)).map((p) => p.id);
      await expect(data.getPrices('yochananof', [sid], ids)).rejects.toThrow('boom');
      fail = false;
      expect((await data.getPrices('yochananof', [sid], ids)).length).toBeGreaterThan(0);
      expect(calls.prices).toBe(1);
    });
  });
});
