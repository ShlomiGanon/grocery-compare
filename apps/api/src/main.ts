import { buildApp } from './app';
import { bootstrapData } from './bootstrap';
import { createCache } from './cache/cache';
import { backfillSizes } from './catalog/size-backfill';
import { PriceDataService } from './cache/price-data';
import { loadEnv } from './config/env';
import { BackupScheduler } from './db/backup';
import { openDatabase } from './db/database';
import { RealDataInDemoDatabaseError } from './db/demo-guard';
import { chooseStoreGeocoder } from './geocode/choose';
import { StoreLocator } from './geocode/store-locator';
import { GoogleGeocoder, NominatimGeocoder, type Geocoder } from './geocode/geocoder';
import { MockPriceProvider } from './providers/mock/mock-provider';
import { PriceIlClient } from './providers/priceil/client';
import { PriceIlProvider } from './providers/priceil/priceil-provider';
import { isBasketProvider, type PriceProvider } from './providers/price-provider';
import { KyselyAccountRepository } from './repos/accounts';
import { straightLineDistance } from './repos/stores';
import { StoreSync } from './sync/store-sync';
import { PriceFetcher } from './prices/fetcher';
import { PriceCacheRepository } from './prices/price-cache';
import { loadPopularBaskets, PriceRefresher } from './prices/refresher';
import { loadClubRegistry } from './clubs/catalog';
import { resolve } from 'node:path';
import { loadEvalBarcodes, PriceFileIngest } from './prices/files/ingest';
import { PriceFileRepository } from './prices/files/repo';
import { PriceFileScheduler } from './prices/files/scheduler';
import { priceFilesStatus } from './prices/files/status';
import { RegistryLearner } from './catalog/learn';
import { areaSnapshots } from './compare/snapshots';
import { PackSizeRepository } from './prices/pack-sizes';
import { createAdapter } from './transparency/adapters';
import { loadTransparencyStores, parseChainList, TransparencyIngest, TransparencyScheduler } from './transparency/ingest';
import { PromotionRepository } from './transparency/repo';
import { FileStoreMapRepository } from './transparency/store-map';
import { transparencyStatus } from './transparency/status';

// optional repo-root .env (variables already set in the environment win)
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}

async function main() {
  const env = loadEnv();
  // the app logger only exists after buildApp; until then (and for the provider) log through this late-bound adapter
  let appLog: { info(o: unknown, m?: string): void; warn(o: unknown, m?: string): void } | null = null;
  const log = {
    info: (o: unknown, m?: string) => (appLog ? appLog.info(o, m) : console.log(m ?? '')),
    warn: (o: unknown, m?: string) => (appLog ? appLog.warn(o, m) : console.warn(m ?? '')),
  };

  const geocoder: Geocoder =
    env.GEOCODER === 'google'
      ? new GoogleGeocoder(env.GOOGLE_GEOCODING_API_KEY ?? (() => { throw new Error('GOOGLE_GEOCODING_API_KEY is required when GEOCODER=google'); })())
      : new NominatimGeocoder(env.NOMINATIM_URL, env.NOMINATIM_USER_AGENT);

  // Store geocoding (PriceIL delivers no coordinates): Google when a key is set (fast), otherwise Nominatim under its usage policy
  const storeGeo = chooseStoreGeocoder(env);

  // Single-file SQLite database (WAL, foreign keys). No external services required.
  const handle = openDatabase(env.DATABASE_PATH);
  const cache = createCache(env.REDIS_URL, env.LRU_MAX_ENTRIES);

  const priceIlClient =
    env.PRICE_PROVIDER === 'priceil'
      ? new PriceIlClient({
            baseUrl: env.PRICEIL_BASE_URL,
            apiKey: env.PRICEIL_API_KEY,
            timeoutMs: env.PRICEIL_TIMEOUT_MS,
            maxRetries: env.PRICEIL_MAX_RETRIES,
            rateLimit: env.PRICEIL_RATE_LIMIT,
            backgroundTimeoutMs: env.PRICEIL_BACKGROUND_TIMEOUT_MS,
            rateWindowMs: env.PRICEIL_RATE_WINDOW_MS,
            maxConcurrent: env.PRICEIL_MAX_CONCURRENCY,
            cache,
            log,
          })
      : null;
  const provider: PriceProvider = priceIlClient
    ? new PriceIlProvider({ client: priceIlClient, ttl: { search: env.PRICEIL_TTL_SEARCH, groups: env.PRICEIL_TTL_GROUPS, basket: env.PRICEIL_TTL_BASKET }, log })
    : new MockPriceProvider();
  const basket = isBasketProvider(provider);

  // basket sources sync stores in the background (see StoreSync); per-chain mock data is seeded right away
  const { stores, registry } = await bootstrapData(handle, provider, console.log, {
    syncStores: !basket,
    allowRealDb: env.DEMO_ALLOW_REAL_DB,
    databasePath: env.DATABASE_PATH,
    backupKeep: env.DB_BACKUP_KEEP,
  });
  const accounts = new KyselyAccountRepository(handle.db);

  console.log(`provider: ${provider.name}; cache: ${env.REDIS_URL ? 'redis' : 'in-memory LRU'}; database: ${env.DATABASE_PATH}`);
  const data = new PriceDataService(provider, registry, cache, { prices: env.CACHE_TTL_PRICES, promos: env.CACHE_TTL_PROMOS, products: env.CACHE_TTL_PRODUCTS });
  const holder: { sync: StoreSync | null } = { sync: null };
  // basket sources: prices are cached per (store, product) in SQLite and fetched in batches (docs/PRICEIL_NOTES.md)
  const priceCache = new PriceCacheRepository(handle.db);
  const prices = isBasketProvider(provider) ? { cache: priceCache, fetcher: new PriceFetcher({ source: provider, registry, cache: priceCache, batchSize: env.PRICEIL_BATCH_SIZE, log }) } : undefined;
  // background refresh of the cache: compared baskets first, then the popular baskets (started once the server listens)
  const popular = loadPopularBaskets(resolve(env.POPULAR_BASKETS_FILE), log);
  const refresher =
    prices && isBasketProvider(provider) && env.REFRESH_ENABLED
      ? new PriceRefresher({ cache: priceCache, fetcher: prices.fetcher, stores, registry, sourceName: provider.name, config: env, popular, log })
      : null;
  // promotions and club prices from the chains' price-transparency files, once a day (PriceIL stays the regular-price source)
  const promotions = basket && env.TRANSPARENCY_ENABLED ? new PromotionRepository(handle.db) : null;
  const transparency = promotions
    ? (() => {
        const adapters = parseChainList(env.TRANSPARENCY_CHAINS, log).map((k) => createAdapter(k, { timeoutMs: env.TRANSPARENCY_TIMEOUT_MS }));
        // the file-store map lives in the database (Layer 2); the JSON file is its seed and manual-override file
        const seedMap = loadTransparencyStores(resolve(env.TRANSPARENCY_STORES_FILE), log);
        const storeMap = new FileStoreMapRepository(handle.raw);
        storeMap.seed(seedMap, new Date());
        const ingest = new TransparencyIngest({ repo: promotions, adapters, mapping: storeMap.asMappingFile(seedMap), stores, compareLog: priceCache, popular, config: env, log });
        const scheduler = new TransparencyScheduler(ingest, { runAt: env.TRANSPARENCY_RUN_AT, state: { get: (k) => stores.getState(k), set: (k, v) => stores.setState(k, v) }, log });
        return { adapters, ingest, scheduler };
      })()
    : null;
  // Phase 11 Layer 1 in shadow mode: the chains' price files are ingested and checked; the comparison stays on PriceIL
  const priceFiles =
    transparency && env.PRICE_FILES_MODE === 'shadow'
      ? (() => {
          const enabled = new Set(transparency.ingest.chainIds);
          const adapters = parseChainList(env.PRICE_FILES_CHAINS, log)
            .map((k) => createAdapter(k, { timeoutMs: env.TRANSPARENCY_TIMEOUT_MS }))
            .filter((a) => enabled.has(a.chainId) || (log.warn({ chain: a.key }, 'PRICE_FILES_CHAINS names a chain not in TRANSPARENCY_CHAINS; ignored'), false));
          const repo = new PriceFileRepository(handle.raw);
          const learner = new RegistryLearner(handle.raw);
          const ingest = new PriceFileIngest({
            repo,
            adapters,
            targets: () => transparency.ingest.targets(),
            coverage: async (chainId) => (await transparency.ingest.coverage()).get(chainId) ?? { inAreas: 0, mapped: 0 },
            evalBarcodes: loadEvalBarcodes(resolve(env.PRICE_FILES_EVAL_FILE), log),
            log,
            // Layer 2: the registry learns the new items of every chain whose files were applied (shadow and on only)
            afterPass: (chainIds) => {
              for (const chainId of chainIds) {
                const r = learner.learnChain(chainId, new Date());
                if (r.rows) log.info({ ...r }, `registry learned ${r.rows} chain items of ${chainId}: ${r.products} new products, ${r.aliases} new aliases`);
              }
            },
          });
          const scheduler = new PriceFileScheduler(ingest, { runAt: env.PRICE_FILES_RUN_AT, deltas: env.PRICE_FILES_DELTAS, state: { get: (k) => stores.getState(k), set: (k, v) => stores.setState(k, v) }, log });
          // /v1/health and /v1/status: each chain's source by the checks, and the shadow price differences
          const status = () => priceFilesStatus({ repo, chains: adapters.map((a) => ({ key: a.key, chainId: a.chainId })), mode: env.PRICE_FILES_MODE });
          return { scheduler, status };
        })()
      : null;
  if (env.PRICE_FILES_MODE === 'shadow' && !priceFiles) log.warn({}, 'PRICE_FILES_MODE=shadow needs PriceIL basket mode with TRANSPARENCY_ENABLED; price files are off');
  const app = await buildApp({
    env, data, stores, distance: straightLineDistance, accounts, geocoder, prices,
    packSizes: basket ? new PackSizeRepository(handle.raw) : undefined,
    snapshots: basket && env.FAST_ENGINE !== 'off' ? areaSnapshots(env, handle) : undefined,
    warmUpSnapshots: basket && env.FAST_ENGINE !== 'off',
    // the new user's starter basket: the first popular basket's staples (curated barcodes)
    sampleBasket: { barcodes: popular[0]?.barcodes ?? [] },
    clubRegistry: loadClubRegistry(resolve(env.CLUBS_FILE), log),
    refresher: refresher ? { status: async () => ({ ...(await refresher.status()), queuedRequests: priceIlClient?.queued ?? 0 }), prewarm: (area) => refresher.prewarm(area) } : undefined,
    priceSource: priceIlClient ? { health: () => priceIlClient.health() } : undefined,
    promotions:
      promotions && transparency
        ? { repo: promotions, maxAgeHours: env.TRANSPARENCY_MAX_AGE_HOURS, chains: new Set(transparency.ingest.chainIds), chainFailed: (id) => transparency.ingest.chainFailed(id) }
        : undefined,
    transparency:
      promotions && transparency
        ? { status: (now) => transparencyStatus({ ingest: transparency.ingest, repo: promotions, adapters: transparency.adapters, maxAgeHours: env.TRANSPARENCY_MAX_AGE_HOURS, lastRunDay: () => transparency.scheduler.lastRunDay }, now) }
        : undefined,
    // shadow only (D-41): the status blocks, no compare source; PRICE_FILES_MODE=on is not offered yet
    priceFiles: priceFiles ? { status: priceFiles.status } : undefined,
    storeSync: basket ? { status: () => holder.sync?.status() ?? { ready: false, storeCount: 0, geocoding: null }, prioritize: (ids) => holder.sync?.prioritize(ids) } : undefined,
  });
  appLog = app.log;

  const sync = basket
    ? new StoreSync(
        provider,
        stores,
        env.PRICEIL_STORE_GEOCODE === 'off' ? null : new StoreLocator(handle.db, storeGeo.geocoder, { source: storeGeo.name, minIntervalMs: storeGeo.initialIntervalMs, log: app.log }),
        {
          intervalHours: env.STORE_SYNC_INTERVAL_HOURS,
          enabled: env.STORE_SYNC_ENABLED,
          log: app.log,
          geocode: env.PRICEIL_STORE_GEOCODE,
          initialIntervalMs: storeGeo.initialIntervalMs,
          periodicIntervalMs: storeGeo.periodicIntervalMs,
        },
      )
    : null;
  holder.sync = sync;

  // daily local backup of a file database (none for ":memory:")
  const inMemory = env.DATABASE_PATH === ':memory:' || env.DATABASE_PATH === '';
  const backups =
    env.DB_BACKUP_ENABLED && !inMemory
      ? new BackupScheduler(handle.raw, { databasePath: env.DATABASE_PATH, keep: env.DB_BACKUP_KEEP, intervalHours: env.DB_BACKUP_INTERVAL_HOURS, log: app.log })
      : null;

  const close = async () => {
    sync?.stop();
    refresher?.stop();
    backups?.stop();
    transparency?.scheduler.stop();
    priceFiles?.scheduler.stop();
    await app.close();
    await cache.close();
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  await app.listen({ port: env.PORT, host: env.HOST });
  await sync?.start();
  refresher?.start();
  backups?.start();
  transparency?.scheduler.start();
  priceFiles?.scheduler.start();

  // one-time: give every saved PriceIL product its pack size from the source's own fields (background, rate-limited)
  if (isBasketProvider(provider) && !(await stores.getState('size_backfill_v1'))) {
    void backfillSizes(registry, provider, { log: app.log })
      .then((r) => (r.failed === 0 ? stores.setState('size_backfill_v1', new Date().toISOString()) : undefined))
      .catch((e) => app.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'size backfill failed; it runs again on the next start'));
  }
}

main().catch((e) => {
  // a refused demo start is a setup mistake, not a crash: the message says what to do, without a stack trace
  console.error(e instanceof RealDataInDemoDatabaseError ? e.message : e);
  process.exit(1);
});
