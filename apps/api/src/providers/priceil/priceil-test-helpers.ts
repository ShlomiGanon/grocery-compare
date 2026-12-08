import { afterEach } from 'vitest';
import { expect } from 'vitest';
import { buildApp } from '../../app';
import { LruCache } from '../../cache/cache';
import { PriceDataService } from '../../cache/price-data';
import { KyselyProductRegistry } from '../../catalog/kysely-registry';
import { loadEnv } from '../../config/env';
import type { DbHandle } from '../../db/database';
import { NominatimGeocoder } from '../../geocode/geocoder';
import { KyselyAccountRepository } from '../../repos/accounts';
import { KyselyStoreRepository, straightLineDistance } from '../../repos/stores';
import { freshDb } from '../../test/context';
import { PriceIlClient } from './client';
import { fakePriceIl } from './fake-priceil';
import { PriceIlProvider } from './priceil-provider';
import { PriceFetcher } from '../../prices/fetcher';
import { PriceCacheRepository } from '../../prices/price-cache';

export const NOW = new Date('2026-11-10T13:30:00Z');
export const PT = { lat: 32.0889, lng: 34.8864 }; // Petah Tikva
const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});

export function setup(opts: { handlers?: Parameters<typeof fakePriceIl>[0]; env?: Record<string, string>; locateCity?: (c: string) => Promise<{ lat: number; lng: number } | null>; /** requests per minute (default: the keyless 18; the test sleep returns at once) */ rateLimit?: number } = {}) {
  const h = freshDb();
  handles.push(h);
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
  const prices = { cache: priceCache, fetcher: new PriceFetcher({ source: provider, registry, cache: priceCache, batchSize: env.PRICEIL_BATCH_SIZE, now: () => NOW, log }) };
  return { h, fake, logs, client, provider, registry, stores, accounts, data, cache, prices, env };
}

/** stores near Petah Tikva (ids are real PriceIL store ids that appear in the recorded basket fixtures) */
export async function seedStores(s: ReturnType<typeof setup>) {
  const near = (km: number) => ({ lat: PT.lat + km / 111.2, lng: PT.lng });
  const mk = (id: number, chainId: string, name: string, km: number) => ({ id: String(id), chainId, name, address: 'x', city: 'פתח תקוה', precision: 'city' as const, ...near(km) });
  await s.stores.upsertStores(
    [{ id: '7290027600007', nameHe: 'שופרסל' }, { id: '7290000000001', nameHe: 'סיטי מרקט' }],
    [
      mk(704, '7290027600007', 'דיל פ"ת', 1), // found 1 in the nationwide comparison, bread exact, eggs by name, milk missing
      mk(1844, '7290000000001', 'סיטי מרקט עין גנים', 2), // found 2, 3 in the breakdown (bread by name)
      mk(808, '7290027600007', 'אקספרס סוקולוב', 3), // no recorded breakdown: /basket/total answers 404
      mk(1807, '7290000000001', 'סיטי מרקט חולון', 25), // all 3 items, but outside a 10 km radius
    ],
  );
}

export async function searchProduct(app: Awaited<ReturnType<typeof buildApp>>, q: string, name: string) {
  const res = await app.inject({ url: `/v1/products/search?q=${encodeURIComponent(q)}&limit=10` });
  expect(res.statusCode).toBe(200);
  const p = res.json().items.find((x: any) => x.nameHe === name);
  expect(p, `${name} in search results`).toBeTruthy();
  return p as { id: string; nameHe: string; isWeighted: boolean };
}

export async function appFor(s: ReturnType<typeof setup>, logStream?: import('node:stream').Writable) {
  return buildApp({ env: s.env, data: s.data, stores: s.stores, distance: straightLineDistance, accounts: s.accounts, geocoder: new NominatimGeocoder('http://127.0.0.1:1'), now: () => NOW, logStream, prices: s.prices });
}

