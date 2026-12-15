import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { matchChainStores, parseStoresFile, type FileStore, type TransparencyStoresFile } from '../src/transparency/stores';

/**
 * pnpm transparency:stores --db <copy of grocery.db> --dir <folder of Stores files>
 *
 * Regenerates data/transparency-stores.json: for each chain, the chain's file store number → the DB (PriceIL) store ids, by branch
 * name, then address (src/transparency/stores.ts). The hand-checked `manual` pairs already in the file are kept and win. The database
 * is opened read-only; use a copy of the real one. The Stores files are the chains' own published ones (any name that contains the
 * chain id, gzip or plain, as downloaded).
 */
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dbPath = arg('db');
const dir = arg('dir');
const out = resolve(arg('out') ?? '../../data/transparency-stores.json');
if (!dbPath || !dir) {
  console.error('usage: pnpm transparency:stores --db <copy of grocery.db> --dir <folder of Stores files> [--out data/transparency-stores.json]');
  process.exit(2);
}

const CHAINS: Record<string, string> = {
  '7290027600007': 'שופרסל',
  '7290058140886': 'רמי לוי',
  '7290055700007': 'קרפור',
  '7290696200003': 'ויקטורי',
};

let previous: TransparencyStoresFile | null = null;
try {
  previous = JSON.parse(readFileSync(out, 'utf8')) as TransparencyStoresFile;
} catch {
  /* first run */
}

const db = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
const result: TransparencyStoresFile = { generated: new Date().toISOString().slice(0, 10), chains: {} };
for (const [chainId, name] of Object.entries(CHAINS)) {
  const file = readdirSync(dir).find((f) => f.includes(chainId) && /stores/i.test(f));
  if (!file) {
    console.warn(`${name}: no Stores file with ${chainId} in its name in ${dir}; kept as it was`);
    if (previous?.chains[chainId]) result.chains[chainId] = previous.chains[chainId];
    continue;
  }
  const fileStores: FileStore[] = await parseStoresFile(readFileSync(join(dir, file)));
  const dbStores = db.prepare('SELECT id, name, address, city FROM stores WHERE chain_id = ? ORDER BY id').all(chainId) as Array<{ id: string; name: string; address: string; city: string }>;
  const manual = previous?.chains[chainId]?.manual ?? {};
  const m = matchChainStores(chainId, fileStores, dbStores, manual);
  result.chains[chainId] = {
    name,
    fileStores: fileStores.length,
    dbStores: dbStores.length,
    matchedDbStores: m.matchedDbStores,
    stores: Object.fromEntries(Object.entries(m.stores).sort((a, b) => Number(a[0]) - Number(b[0]))),
    manual,
    unmatched: m.unmatchedDb.map((d) => `${d.id} ${d.name} | ${d.address} | ${d.city}`),
  };
  console.log(
    `${name}: ${m.matchedDbStores} of ${dbStores.length} DB stores matched (${((m.matchedDbStores / Math.max(1, dbStores.length)) * 100).toFixed(1)} %): ` +
      `${m.byName} by name, ${m.byAddress} by address, ${m.manual} manual; ${fileStores.length} stores in the file`,
  );
}
db.close();
writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log(`written: ${out}`);
