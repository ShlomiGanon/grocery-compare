import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KyselyProductRegistry } from '../src/catalog/kysely-registry';
import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { pendingMigrations } from '../src/db/migrate';
import { evalOverlap, RECALL_MIN, SHELF_MIN, type EvalItem } from '../src/index/eval-overlap';

/**
 * pnpm --filter @grocery/api prices:eval-overlap [-- --baskets ../../data/eval-baskets.json]
 *
 * The Layer 2 eval-basket measurement (docs/PHASE11_LAYER2_DESIGN.md, section 7) over the database at DATABASE_PATH after a shadow
 * run (PRICE_FILES_MODE=shadow filled store_prices from the chains' files and the registry learned them). Prints the shelf overlap
 * of each chain's median store and the name-search recall; exits 1 below 75 % overlap or 90 % recall. Reads only: no network, no
 * PriceIL call, no write. Run it in the Layer 2 acceptance and after any change to normalization or learning.
 */
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const i = process.argv.indexOf('--baskets');
const basketsPath = resolve(i > 0 ? process.argv[i + 1] : '../../data/eval-baskets.json');
const items = (JSON.parse(readFileSync(basketsPath, 'utf8')) as Array<{ items: EvalItem[] }>).flatMap((b) => b.items);
const env = loadEnv();
const handle = openDatabase(env.DATABASE_PATH);
try {
  if (pendingMigrations(handle.raw).length) throw new Error(`${env.DATABASE_PATH} has pending migrations: start the API on it once first`);
  const r = await evalOverlap(handle.raw, new KyselyProductRegistry(handle.db), items);
  console.table(r.chains.map((c) => ({ chain: c.chainId, stores: c.stores, medianStore: c.medianStore, shelf: `${(c.shelf * 100).toFixed(1)} %` })));
  console.log(`search: ${r.search.found} of ${r.search.known} known eval items in the top 5 (${r.search.items} items, ${r.search.items - r.search.known} not in the registry)`);
  if (r.search.misses.length) console.log(`missed: ${r.search.misses.join(', ')}`);
  console.log(r.ok ? 'PASS' : `FAIL: needs ≥ ${SHELF_MIN * 100} % shelf overlap per chain and ≥ ${RECALL_MIN * 100} % search recall`);
  process.exitCode = r.ok ? 0 : 1;
} finally {
  await handle.close();
}
