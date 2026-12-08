import type BetterSqlite3 from 'better-sqlite3';

/**
 * The demo data source (PRICE_PROVIDER=mock) syncs its own stores into the database it opens and prunes every other store
 * (bootstrapData). Pointed at the real database by mistake, it replaces the real branch list with the demo set. This check runs
 * before that sync and refuses to go on when the database holds real price-source data, unless DEMO_ALLOW_REAL_DB is set.
 */
export class RealDataInDemoDatabaseError extends Error {
  constructor(
    readonly databasePath: string,
    readonly reasons: string[],
  ) {
    super(
      `Refusing to start the demo data source (PRICE_PROVIDER=mock) on the database ${databasePath}: it holds real price-source ` +
        `data (${reasons.join('; ')}). Starting would replace its stores with the demo set. Use a throw-away database ` +
        `(DATABASE_PATH=:memory:) or another file for demo runs, or set DEMO_ALLOW_REAL_DB=1 to replace the real data on purpose.`,
    );
    this.name = 'RealDataInDemoDatabaseError';
  }
}

const tableExists = (raw: BetterSqlite3.Database, name: string) =>
  raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/**
 * What in the database comes from a real price source, in words (empty = nothing; safe for the demo):
 * - stores that are not in the demo set (`demoStoreIds`);
 * - store-sync markers (`stores_synced_at…`): only the background store sync of a real source writes them, and the demo sync deletes
 *   the suffixed ones, so a demo database never has them;
 * - cached prices: only real (basket) sources fill price_cache;
 * - prices from the chains' files (Phase 11, store_prices): only the price-file ingestion writes them.
 */
export function findRealProviderData(raw: BetterSqlite3.Database, demoStoreIds: ReadonlySet<string>): string[] {
  const reasons: string[] = [];
  if (tableExists(raw, 'stores')) {
    const ids = raw.prepare('SELECT id FROM stores').pluck().all() as string[];
    const foreign = ids.filter((id) => !demoStoreIds.has(id)).length;
    if (foreign) reasons.push(`${foreign} of its ${ids.length} stores are not in the demo set of ${demoStoreIds.size}`);
  }
  if (tableExists(raw, 'sync_state')) {
    const keys = raw.prepare("SELECT key FROM sync_state WHERE key LIKE 'stores_synced_at%'").pluck().all() as string[];
    if (keys.length) {
      const sources = [...new Set(keys.map((k) => k.split(':')[1] ?? 'an earlier version'))];
      reasons.push(`store-sync markers of ${sources.join(', ')}`);
    }
  }
  if (tableExists(raw, 'price_cache')) {
    const n = raw.prepare('SELECT count(*) FROM price_cache').pluck().get() as number;
    if (n) reasons.push(`${n} cached real prices`);
  }
  if (tableExists(raw, 'store_prices')) {
    const n = raw.prepare('SELECT count(*) FROM store_prices').pluck().get() as number;
    if (n) reasons.push(`${n} prices from the chains' files`);
  }
  return reasons;
}

/** throws RealDataInDemoDatabaseError when the database holds real price-source data and `allowRealDb` is not set */
export function assertDemoDatabase(
  raw: BetterSqlite3.Database,
  demoStoreIds: ReadonlySet<string>,
  opts: { allowRealDb?: boolean; databasePath?: string; say?: (msg: string) => void } = {},
): void {
  const reasons = findRealProviderData(raw, demoStoreIds);
  if (!reasons.length) return;
  if (!opts.allowRealDb) throw new RealDataInDemoDatabaseError(opts.databasePath ?? 'in use', reasons);
  opts.say?.(`DEMO_ALLOW_REAL_DB is set: replacing real price-source data with the demo set (${reasons.join('; ')})`);
}
