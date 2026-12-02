import { buildApp } from '../app';
import { LruCache } from '../cache/cache';
import { PriceDataService } from '../cache/price-data';
import { KyselyProductRegistry } from '../catalog/kysely-registry';
import { loadEnv } from '../config/env';
import { openDatabase, type DbHandle } from '../db/database';
import { migrate } from '../db/migrate';
import { NominatimGeocoder } from '../geocode/geocoder';
import type { LocatedStore } from '../providers/price-provider';
import { MockPriceProvider } from '../providers/mock/mock-provider';
import { KyselyAccountRepository } from '../repos/accounts';
import { KyselyStoreRepository, straightLineDistance } from '../repos/stores';

export const NOW = new Date('2026-06-10T10:00:00Z');

/** A fresh, real, migrated SQLite database (":memory:" unless a path is given). Never mocked. */
export function freshDb(path = ':memory:'): DbHandle {
  const handle = openDatabase(path);
  migrate(handle.raw);
  return handle;
}

export interface TestContextOptions {
  failChains?: string[];
  env?: Record<string, string>;
  /** skip syncing the mock stores/catalog (for repository-level tests) */
  empty?: boolean;
  /** capture API log output */
  logStream?: import('node:stream').Writable;
  /** store sync state (to test the "loading store data" state) */
  storeSync?: { status(): { ready: boolean; storeCount: number; geocoding: { done: number; total: number } | null }; prioritize(ids: string[]): void };
  /** starter basket configuration (GET /v1/baskets/sample) */
  sampleBasket?: { barcodes: string[]; queries?: string[] };
  /** address lookup (default: a geocoder that cannot be reached) */
  geocoder?: import('../geocode/geocoder').Geocoder;
  /** background refresh hooks (/v1/status, POST /v1/areas/prepare) */
  refresher?: import('../app').AppDeps['refresher'];
}

/** Full app on a fresh SQLite database with the mock provider. */
export async function createTestContext(opts: TestContextOptions = {}) {
  const handle = freshDb();
  const env = loadEnv({ NODE_ENV: 'test', ...opts.env });
  const provider = new MockPriceProvider({ now: () => NOW, failChains: opts.failChains });
  const stores = new KyselyStoreRepository(handle.db);
  const registry = new KyselyProductRegistry(handle.db);
  const accounts = new KyselyAccountRepository(handle.db);
  if (!opts.empty) {
    await stores.upsertStores(await provider.listChains(), (await provider.listStores()) as LocatedStore[]);
    await registry.syncCatalog(await provider.listCatalog());
  }
  const data = new PriceDataService(provider, registry, new LruCache(), { prices: 60, promos: 60, products: 60 });
  const app = await buildApp({
    env, data, stores, distance: straightLineDistance, accounts,
    geocoder: opts.geocoder ?? new NominatimGeocoder('http://127.0.0.1:1'), now: () => NOW, logStream: opts.logStream, storeSync: opts.storeSync, sampleBasket: opts.sampleBasket,
    refresher: opts.refresher,
  });
  const close = async () => {
    await app.close();
    await handle.close();
  };
  return { app, handle, provider, stores, registry, accounts, data, close };
}
