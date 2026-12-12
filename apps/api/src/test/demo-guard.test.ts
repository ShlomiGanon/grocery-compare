import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bootstrapData } from '../bootstrap';
import { openDatabase, type DbHandle } from '../db/database';
import { findRealProviderData, RealDataInDemoDatabaseError } from '../db/demo-guard';
import { MockPriceProvider } from '../providers/mock/mock-provider';

const quiet = () => {};

/** a demo database, then the given "real source" rows on top of it */
async function demoDb(extra: (h: DbHandle) => void = () => {}) {
  const h = openDatabase(':memory:');
  await bootstrapData(h, new MockPriceProvider(), quiet);
  extra(h);
  return h;
}
const firstStore = (h: DbHandle) => h.raw.prepare('SELECT id, chain_id FROM stores ORDER BY id LIMIT 1').get() as { id: string; chain_id: string };
const addRealStore = (h: DbHandle) => {
  const { chain_id } = firstStore(h);
  h.raw.prepare("INSERT INTO stores (id, chain_id, name, lat, lng) VALUES (?, ?, 'real branch', 32.08, 34.78)").run(`${chain_id}:real-001`, chain_id);
};
const count = (h: DbHandle, sql: string) => h.raw.prepare(sql).pluck().get() as number;

describe('demo data source on a database with real price-source data (DEMO_ALLOW_REAL_DB)', () => {
  it('starts on an empty database and again on its own demo database', async () => {
    const h = await demoDb();
    expect(count(h, 'SELECT count(*) FROM stores')).toBe(55);
    await expect(bootstrapData(h, new MockPriceProvider(), quiet)).resolves.toBeTruthy(); // a restart of the demo
    expect(findRealProviderData(h.raw, new Set())).toHaveLength(1); // (only "not in the demo set" when the demo set is empty)
  });

  it('refuses a database with stores outside the demo set, says what to do, and changes nothing', async () => {
    const h = await demoDb(addRealStore);
    const err = await bootstrapData(h, new MockPriceProvider(), quiet, { databasePath: './data/grocery.db' }).catch((e) => e);
    expect(err).toBeInstanceOf(RealDataInDemoDatabaseError);
    expect(err.message).toContain('./data/grocery.db');
    expect(err.message).toContain('1 of its 56 stores are not in the demo set');
    expect(err.message).toContain('DATABASE_PATH=:memory:');
    expect(err.message).toContain('DEMO_ALLOW_REAL_DB=1');
    expect(count(h, 'SELECT count(*) FROM stores')).toBe(56); // the real store is still there
  });

  it('refuses a database with a real source’s store-sync markers or cached prices, even with only demo stores', async () => {
    const marked = await demoDb((h) => h.raw.prepare("INSERT INTO sync_state (key, value) VALUES ('stores_synced_at:priceil', '2026-12-01T00:00:00Z')").run());
    await expect(bootstrapData(marked, new MockPriceProvider(), quiet)).rejects.toThrow(/store-sync markers of priceil/);
    const legacy = await demoDb((h) => h.raw.prepare("INSERT INTO sync_state (key, value) VALUES ('stores_synced_at', '2026-11-10T00:00:00Z')").run());
    await expect(bootstrapData(legacy, new MockPriceProvider(), quiet)).rejects.toThrow(/store-sync markers of an earlier version/);
    const priced = await demoDb((h) =>
      h.raw
        .prepare("INSERT INTO price_cache (store_id, product_id, price, match_kind, fetched_at) VALUES (?, 'p1', 5.9, 'exact', '2026-12-01T00:00:00Z')")
        .run(firstStore(h).id),
    );
    await expect(bootstrapData(priced, new MockPriceProvider(), quiet)).rejects.toThrow(/1 cached real prices/);
    // Phase 11: prices from the chains' files are real data too
    const filed = await demoDb((h) => h.raw.prepare("INSERT INTO store_prices (store_id, barcode, price, source_file_id) VALUES (?, '7290000000001', 5.9, 1)").run(firstStore(h).id));
    await expect(bootstrapData(filed, new MockPriceProvider(), quiet)).rejects.toThrow(/1 prices from the chains' files/);
  });

  it('with DEMO_ALLOW_REAL_DB the real data is replaced and the database is a plain demo database afterwards', async () => {
    const h = await demoDb((db) => {
      addRealStore(db);
      db.raw.prepare("INSERT INTO sync_state (key, value) VALUES ('stores_synced_at', 'x'), ('stores_synced_at:priceil', 'x')").run();
      db.raw.prepare("INSERT INTO price_cache (store_id, product_id, price, match_kind, fetched_at) VALUES (?, 'p1', 5.9, 'exact', 'x')").run(`${firstStore(db).chain_id}:real-001`);
    });
    const said: string[] = [];
    await bootstrapData(h, new MockPriceProvider(), (m) => said.push(m), { allowRealDb: true });
    expect(said.some((m) => m.startsWith('DEMO_ALLOW_REAL_DB is set'))).toBe(true);
    expect(count(h, 'SELECT count(*) FROM stores')).toBe(55);
    expect(count(h, "SELECT count(*) FROM sync_state WHERE key LIKE 'stores_synced_at%'")).toBe(0);
    expect(count(h, 'SELECT count(*) FROM price_cache')).toBe(0);
    await expect(bootstrapData(h, new MockPriceProvider(), quiet)).resolves.toBeTruthy(); // next start needs no flag
  });

  describe('the API process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'demo-guard-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    const start = (env: Record<string, string>) =>
      spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), 'src/main.ts'], {
        cwd: resolve('.'),
        env: { ...process.env, PRICE_PROVIDER: 'mock', PORT: '0', LOG_LEVEL: 'warn', DB_BACKUP_ENABLED: 'false', ...env },
        encoding: 'utf8',
        timeout: 60_000,
      });

    it('exits 1 with the message, before listening, when started in demo mode on a file with real data', async () => {
      const file = join(dir, 'real.db');
      const h = openDatabase(file);
      await bootstrapData(h, new MockPriceProvider(), quiet);
      addRealStore(h);
      await h.close();
      const r = start({ DATABASE_PATH: file, DEMO_ALLOW_REAL_DB: '0' });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Refusing to start the demo data source (PRICE_PROVIDER=mock)');
      expect(r.stderr).toContain('DATABASE_PATH=:memory:');
      expect(r.stderr).not.toMatch(/\n\s+at /); // no stack trace
      const after = openDatabase(file);
      expect(count(after, 'SELECT count(*) FROM stores')).toBe(56);
      await after.close();
    }, 90_000);
  });
});
