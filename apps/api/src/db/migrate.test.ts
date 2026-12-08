import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import { backupBeforeMigrating } from '../bootstrap';
import { listBackups } from './backup';
import { openDatabase } from './database';
import * as drizzleSchema from './drizzle';
import { listMigrations, migrate, pendingMigrations } from './migrate';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const LEGACY = ['001_init.sql', '002_products.sql', '003_priceil.sql', '004_store_locations.sql', '005_real_data_repairs.sql', '006_unlocated_stores.sql', '007_price_cache.sql', '008_promotions.sql'];
const DRIZZLE = ['drizzle/0000_baseline', 'drizzle/0001_price_files', 'drizzle/0002_registry_learning', 'drizzle/0003_pack_sizes'];
const PRICE_TABLES = ['chain_items', 'chain_source', 'fitness_results', 'ingest_runs', 'source_files', 'store_price_state', 'store_prices'];

const temps: string[] = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'gc-migrate-'));
  temps.push(d);
  return d;
}
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** a migrations folder with only the hand-written 001-008: a database shaped like v1.1.0's */
function legacyOnlyDir() {
  const d = tempDir();
  for (const f of LEGACY) copyFileSync(join(DIR, f), join(d, f));
  return d;
}

describe('migration list', () => {
  it('runs 001-008 in name order, then the drizzle-kit migrations in journal order', () => {
    expect(listMigrations(DIR).map((m) => m.name)).toEqual([...LEGACY, ...DRIZZLE]);
  });

  it('keeps the baseline a no-op and splits drizzle files at their statement breakpoints', () => {
    const [baseline, prices] = listMigrations(DIR).slice(LEGACY.length);
    expect(baseline.statements).toEqual([]);
    expect(prices.statements.length).toBeGreaterThan(PRICE_TABLES.length);
    expect(prices.statements.every((s) => !s.includes('--> statement-breakpoint'))).toBe(true);
  });

  it('applies everything once and records it in the one tracking table', () => {
    const h = openDatabase(':memory:');
    expect(migrate(h.raw, DIR)).toEqual([...LEGACY, ...DRIZZLE]);
    expect(migrate(h.raw, DIR)).toEqual([]);
    expect(pendingMigrations(h.raw, DIR)).toEqual([]);
    const tables = (h.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(PRICE_TABLES));
    expect(tables.filter((t) => t.includes('drizzle'))).toEqual([]);
  });
});

describe('schema drift (docs/PHASE11_LAYER1_DESIGN.md, section 8)', () => {
  it('the Drizzle schema has no change that is not in a generated migration', async () => {
    const meta = join(DIR, 'drizzle', 'meta');
    const last = readdirSync(meta).filter((f) => f.endsWith('_snapshot.json')).sort().at(-1)!;
    const snapshot = JSON.parse(readFileSync(join(meta, last), 'utf8'));
    const current = await generateSQLiteDrizzleJson(drizzleSchema as Record<string, unknown>);
    // what `drizzle-kit generate` would write now; empty = nothing to generate
    expect(await generateSQLiteMigration(snapshot, current)).toEqual([]);
  });

  it('a database built by the runner has exactly the columns and indexes of the Drizzle price tables', () => {
    const h = openDatabase(':memory:');
    migrate(h.raw, DIR);
    for (const t of Object.values(drizzleSchema as Record<string, unknown>).filter((v): v is SQLiteTable => is(v, SQLiteTable))) {
      const cfg = getTableConfig(t);
      if (!PRICE_TABLES.includes(cfg.name)) continue;
      const cols = (h.raw.prepare(`PRAGMA table_info(${cfg.name})`).all() as Array<{ name: string }>).map((c) => c.name).sort();
      expect(cols, cfg.name).toEqual(cfg.columns.map((c) => c.name).sort());
      const idx = (h.raw.prepare(`PRAGMA index_list(${cfg.name})`).all() as Array<{ name: string; origin: string }>).filter((i) => i.origin === 'c').map((i) => i.name).sort();
      expect(idx, cfg.name).toEqual(cfg.indexes.map((i) => i.config.name).sort());
    }
  });
});

describe('upgrading a v1.1.0-shaped database', () => {
  it('adds the price-file tables and loses nothing', () => {
    const h = openDatabase(':memory:');
    expect(migrate(h.raw, legacyOnlyDir())).toEqual(LEGACY);
    h.raw.exec(`
      INSERT INTO chains(id, name_he) VALUES ('c1', 'רשת');
      INSERT INTO stores(id, chain_id, name, lat, lng) VALUES ('s1', 'c1', 'סניף', 32.1, 34.8);
      INSERT INTO products(id, gtin, name_he, category, search_text) VALUES ('p1', '7290000000001', 'חלב', 'dairy', 'חלב');
      INSERT INTO price_cache(store_id, product_id, price, match_kind, fetched_at) VALUES ('s1', 'p1', 6.9, 'exact', '2026-12-08T05:00:00Z');
      INSERT INTO promotions(promo_key, chain_id, promo_id, reward_type, rule, discounted_price, min_qty, starts_at, ends_at) VALUES ('k1', 'c1', '1', '1', 'bundle', 10, 2, '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z');
    `);
    const count = (t: string) => (h.raw.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
    const before = Object.fromEntries(['chains', 'stores', 'products', 'price_cache', 'promotions'].map((t) => [t, count(t)]));

    expect(migrate(h.raw, DIR)).toEqual(DRIZZLE);
    expect(Object.fromEntries(Object.keys(before).map((t) => [t, count(t)]))).toEqual(before);
    for (const t of PRICE_TABLES) expect(count(t), t).toBe(0);

    // the new tables work against the old ones: a store's prices go with the store
    h.raw.prepare("INSERT INTO store_prices(store_id, barcode, price, source_file_id) VALUES ('s1', '7290000000001', 6.5, 1)").run();
    h.raw.prepare("DELETE FROM price_cache WHERE store_id = 's1'").run();
    h.raw.prepare("DELETE FROM stores WHERE id = 's1'").run();
    expect(count('store_prices')).toBe(0);
  });
});

describe('backup before migrating', () => {
  const quiet = () => {};

  it('copies a file database that has pending migrations, and only then', async () => {
    const dir = tempDir();
    const path = join(dir, 'grocery.db');
    const h = openDatabase(path);
    migrate(h.raw, legacyOnlyDir());
    process.env.MIGRATIONS_DIR = DIR;
    try {
      const file = await backupBeforeMigrating(h, quiet, 3);
      expect(file).toMatch(/grocery-\d{8}-\d{6}\.db$/);
      expect(listBackups({ databasePath: path })).toEqual([file]);
      // the copy is the database as it was: 001-008 applied, the drizzle ones not
      const copy = openDatabase(file!);
      expect((copy.raw.prepare('SELECT count(*) AS n FROM schema_migrations').get() as { n: number }).n).toBe(LEGACY.length);
      await copy.close();

      migrate(h.raw);
      expect(await backupBeforeMigrating(h, quiet, 3)).toBeNull(); // nothing pending
    } finally {
      delete process.env.MIGRATIONS_DIR;
      await h.close();
    }
  });

  it('does not copy a new database or an in-memory one', async () => {
    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    const fresh = openDatabase(join(dir, 'new.db'));
    expect(await backupBeforeMigrating(fresh, quiet)).toBeNull();
    expect(listBackups({ databasePath: join(dir, 'new.db') })).toEqual([]);
    await fresh.close();
    expect(await backupBeforeMigrating(openDatabase(':memory:'), quiet)).toBeNull();
  });
});
