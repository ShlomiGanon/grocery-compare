import { KyselyProductRegistry } from './catalog/kysely-registry';
import type { DbHandle } from './db/database';
import { assertDemoDatabase } from './db/demo-guard';
import { migrate } from './db/migrate';
import type { LocatedStore, PriceProvider } from './providers/price-provider';
import { KyselyStoreRepository } from './repos/stores';

/**
 * Brings the database to a ready state: migrations, then branches and the product registry synced from the
 * provider (both idempotent). Output is English and contains no product names.
 */
export async function bootstrapData(
  handle: DbHandle,
  provider: PriceProvider,
  say: (msg: string) => void = console.log,
  opts: { syncStores?: boolean; allowRealDb?: boolean; databasePath?: string } = {},
) {
  const applied = migrate(handle.raw);
  say(applied.length ? `migrations applied: ${applied.join(', ')}` : 'migrations: database already up to date');
  const stores = new KyselyStoreRepository(handle.db);
  const registry = new KyselyProductRegistry(handle.db);
  if (opts.syncStores ?? true) {
    const [chains, branches] = [await provider.listChains(), await provider.listStores()];
    const located = branches.filter((s): s is LocatedStore => s.lat !== null && s.lng !== null);
    // the sync below prunes every store not in this list: refuse to do that to a database with real price-source data
    assertDemoDatabase(handle.raw, new Set(branches.map((s) => s.id)), { allowRealDb: opts.allowRealDb, databasePath: opts.databasePath, say });
    await stores.upsertStores(chains, located);
    await stores.pruneExcept(located.map((s) => s.id)); // drop stores left over from another provider
    // ...and forget that another provider's stores were ever synced (per-provider markers and those of versions before them), so
    // switching back re-syncs instead of trusting an emptied table; their cached prices go with them
    for (const k of ['stores_synced_at', 'stores_ready_at', 'address_pass_completed_at', 'store_sync_logic']) await stores.clearStatePrefix(k);
    handle.raw.prepare('DELETE FROM price_cache WHERE store_id NOT IN (SELECT id FROM stores)').run();
    say(`stores synced: ${branches.length} branches of ${chains.length} chains`);
  }
  const sync = await registry.syncCatalog(await provider.listCatalog());
  say(`catalog synced: ${sync.created} new products, ${sync.matched} chain items matched to existing products`);
  return { stores, registry };
}
