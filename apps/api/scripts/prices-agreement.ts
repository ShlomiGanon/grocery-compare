import { createCache } from '../src/cache/cache';
import { KyselyProductRegistry } from '../src/catalog/kysely-registry';
import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { pendingMigrations } from '../src/db/migrate';
import { PriceFetcher } from '../src/prices/fetcher';
import { agreementPlan, runAgreement } from '../src/prices/files/agreement';
import { PriceFileRepository } from '../src/prices/files/repo';
import { PriceCacheRepository } from '../src/prices/price-cache';
import { backgroundUrgency, PriceIlClient } from '../src/providers/priceil/client';
import { PriceIlProvider } from '../src/providers/priceil/priceil-provider';
import { createAdapter } from '../src/transparency/adapters';
import { parseChainList } from '../src/transparency/ingest';

/**
 * pnpm prices:agreement -- --chain <shufersal|rami_levy|carrefour|victory> [--pairs 50] [--dry-run]
 *
 * The agreement check with PriceIL (fitness check C6, docs/PHASE11_LAYER1_DESIGN.md sections 6 and 12). NEVER scheduled: run it
 * only when the owner says "run the agreement check". It reads the database at DATABASE_PATH (the real one, next to its API), picks
 * up to --pairs (store, barcode) pairs that PriceIL priced as exact and the store's file lists, asks PriceIL for them once more
 * (about 5 requests a chain; this process has its own rate limiter, so run it while the API is quiet), compares, records one C6 row
 * and prints the result. --dry-run lists the pairs and the request count only: no PriceIL call and no write.
 */
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dryRun = process.argv.includes('--dry-run');
const key = arg('chain');
const n = Number(arg('pairs') ?? 50);
const quiet = { info: () => {}, warn: (_o: unknown, m?: string) => console.warn(m ?? '') };
const keys = key ? parseChainList(key, { info: () => {}, warn: () => {} }) : [];
if (keys.length !== 1 || !(n > 0 && n <= 200)) {
  console.error('usage: pnpm prices:agreement -- --chain <shufersal|rami_levy|carrefour|victory> [--pairs 50 (1-200)] [--dry-run]');
  process.exit(2);
}
const env = loadEnv();
const chainId = createAdapter(keys[0]).chainId;
const handle = openDatabase(env.DATABASE_PATH);
try {
  // never migrate here: the API that owns the database does that (with a backup first)
  if (pendingMigrations(handle.raw).length) throw new Error(`${env.DATABASE_PATH} has pending migrations: start the API on it once first`);
  const repo = new PriceFileRepository(handle.raw);
  const plan = agreementPlan(repo, chainId, n, env.PRICEIL_BATCH_SIZE);
  console.log(`${keys[0]} (${chainId}): ${plan.pairs.length} pairs at ${plan.stores.length} stores, ${plan.requests} PriceIL requests`);
  console.table(plan.pairs.map((p) => ({ store: p.storeId, barcode: p.barcode, file: p.filePrice, cached: p.cachedPrice, cachedAt: p.fetchedAt })));
  if (dryRun) {
    console.log('dry run: nothing sent to PriceIL, nothing written');
  } else {
    if (env.PRICE_PROVIDER !== 'priceil') throw new Error('the agreement check needs PRICE_PROVIDER=priceil (and the real database)');
    if (!plan.pairs.length) throw new Error('no pairs: the chain needs a shadow run (store_prices) and cached exact PriceIL prices at the same stores');
    const client = new PriceIlClient({
      baseUrl: env.PRICEIL_BASE_URL,
      apiKey: env.PRICEIL_API_KEY,
      timeoutMs: env.PRICEIL_TIMEOUT_MS,
      maxRetries: env.PRICEIL_MAX_RETRIES,
      rateLimit: env.PRICEIL_RATE_LIMIT,
      backgroundTimeoutMs: env.PRICEIL_BACKGROUND_TIMEOUT_MS,
      rateWindowMs: env.PRICEIL_RATE_WINDOW_MS,
      maxConcurrent: env.PRICEIL_MAX_CONCURRENCY,
      cache: createCache(undefined, 100),
      log: quiet,
    });
    const provider = new PriceIlProvider({ client, ttl: { search: env.PRICEIL_TTL_SEARCH, groups: env.PRICEIL_TTL_GROUPS, basket: env.PRICEIL_TTL_BASKET }, log: quiet });
    const registry = new KyselyProductRegistry(handle.db);
    const fetcher = new PriceFetcher({ source: provider, registry, cache: new PriceCacheRepository(handle.db), batchSize: env.PRICEIL_BATCH_SIZE, log: quiet });
    const out = await runAgreement(
      {
        repo,
        now: () => new Date(),
        fetch: async (storeId, productIds) => {
          const products = await registry.getProducts(productIds);
          const { priced } = await fetcher.sourceProducts(products.map((p) => ({ id: p.id, nameHe: p.nameHe })));
          return fetcher.fetchStore(storeId, priced, { urgency: backgroundUrgency(), waitFinal: true });
        },
      },
      plan,
    );
    console.log(`compared ${out.compared.length} pairs, dropped ${out.dropped} (no longer exact under the same barcode, or the store did not answer)`);
    console.log(`C6 ${out.check.passed ? 'PASSED' : 'FAILED'}: median difference ${out.check.median === null ? 'n/a' : `${(out.check.median * 100).toFixed(2)} %`}, ${(out.check.withinShare * 100).toFixed(0)} % within 5 % (${out.check.threshold})`);
  }
} finally {
  await handle.close();
}
