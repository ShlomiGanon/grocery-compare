import { LruCache } from '../../cache/cache';
import { PriceDataService } from '../../cache/price-data';
import { KyselyProductRegistry } from '../../catalog/kysely-registry';
import { loadEnv } from '../../config/env';
import { PriceFetcher } from '../../prices/fetcher';
import { PriceCacheRepository } from '../../prices/price-cache';
import { KyselyAccountRepository } from '../../repos/accounts';
import { KyselyStoreRepository } from '../../repos/stores';
import { freshDb } from '../../test/context';
import { PriceIlClient } from './client';
import { fakePriceIl } from './fake-priceil';
import { PriceIlProvider } from './priceil-provider';

/**
 * A PriceIL-backed world over a fresh in-memory database and a fake PriceIL (no network): the parts `buildApp` needs. Free of the
 * test runner, so measurement scripts can build it too; tests use `setup()` (priceil-test-helpers.ts), which also closes the database
 * after each test.
 */
export const WORLD_NOW = new Date('2026-11-10T13:30:00Z');

export function priceIlWorld(opts: { handlers?: Parameters<typeof fakePriceIl>[0]; env?: Record<string, string>; locateCity?: (c: string) => Promise<{ lat: number; lng: number } | null>; /** requests per minute (default: the keyless 18; the test sleep returns at once) */ rateLimit?: number } = {}) {
  const h = freshDb();
  const fake = fakePriceIl(opts.handlers);
  const logs: Array<{ obj: any; msg: string }> = [];
  const log = { info: (obj: unknown, msg?: string) => logs.push({ obj, msg: msg ?? '' }), warn: (obj: unknown, msg?: string) => logs.push({ obj, msg: msg ?? '' }) };
  const cache = new LruCache();
  const client = new PriceIlClient({ baseUrl: 'https://api.priceil.dev', timeoutMs: 1000, maxRetries: 1, fetchImpl: fake.fetchImpl, sleep: async () => {}, cache, log, rateLimit: opts.rateLimit });
  const provider = new PriceIlProvider({ client, ttl: { search: 3600, groups: 86400, basket: 900 }, log });
  const registry = new KyselyProductRegistry(h.db);
  const stores = new KyselyStoreRepository(h.db);
  const accounts = new KyselyAccountRepository(h.db);
  const data = new PriceDataService(provider, registry, cache, { prices: 60, promos: 60, products: 60 });
  const env = loadEnv({ NODE_ENV: 'test', PRICE_PROVIDER: 'priceil', ...opts.env });
  const priceCache = new PriceCacheRepository(h.db);
  const prices = { cache: priceCache, fetcher: new PriceFetcher({ source: provider, registry, cache: priceCache, batchSize: env.PRICEIL_BATCH_SIZE, now: () => WORLD_NOW, log }) };
  return { h, fake, logs, client, provider, registry, stores, accounts, data, cache, prices, env };
}
