import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { pendingMigrations } from '../src/db/migrate';
import { pinChainSource } from '../src/prices/files/fitness';
import { PriceFileRepository } from '../src/prices/files/repo';
import { createAdapter } from '../src/transparency/adapters';
import { parseChainList } from '../src/transparency/ingest';

/**
 * pnpm prices:pin -- --chain <shufersal|rami_levy|carrefour|victory> --source <priceil|auto> [--dry-run]
 *
 * Per-chain control (Phase 11 Layer 3, R7; docs/PHASE11_LAYER3_DESIGN.md section 8). `priceil` pins the chain to PriceIL: its stores
 * are priced from PriceIL (cached) on both compare paths from the next comparison on, with no restart, and the daily checks no
 * longer move it. `auto` hands the chain back to the checks (the next pass decides; files only after C6). Pinning to files is not
 * offered. Writes one row of `chain_source` in the database at DATABASE_PATH; --dry-run prints the change only. No network.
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
const keys = parseChainList(arg('chain') ?? '', { info: () => {}, warn: () => {} });
const to = arg('source');
if (keys.length !== 1 || (to !== 'priceil' && to !== 'auto')) {
  console.error('usage: pnpm prices:pin -- --chain <shufersal|rami_levy|carrefour|victory> --source <priceil|auto> [--dry-run]');
  process.exit(2);
}
const env = loadEnv();
const chainId = createAdapter(keys[0]).chainId;
const handle = openDatabase(env.DATABASE_PATH);
try {
  // never migrate here: the API that owns the database does that (with a backup first)
  if (pendingMigrations(handle.raw).length) throw new Error(`${env.DATABASE_PATH} has pending migrations: start the API on it once first`);
  const repo = new PriceFileRepository(handle.raw);
  const { since: _since, ...before } = repo.chainSourceOf(chainId);
  const after = pinChainSource(before, to);
  console.log(`${keys[0]} (${chainId}): ${before.servedFrom}${before.pinned ? ' (pinned)' : ''} -> ${after.servedFrom}${after.pinned ? ' (pinned)' : ''}; reason ${after.reason ?? '-'}`);
  if (dryRun) console.log('dry run: nothing written');
  else {
    repo.setChainSource(chainId, after, new Date());
    console.log('written: the running API uses it from its next comparison');
  }
} finally {
  await handle.close();
}
