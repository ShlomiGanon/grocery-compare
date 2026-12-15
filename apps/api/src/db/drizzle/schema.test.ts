import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { chainItems, chainSource, fitnessResults, ingestRuns, sourceFiles, storePrices, storePriceState } from './index';

// Shape checks only: no database is opened here. The schema-drift tests against the generated migrations and a database built by
// the migration runner are in src/db/migrate.test.ts (docs/PHASE11_LAYER1_DESIGN.md, section 8).
const cfg = (t: Parameters<typeof getTableConfig>[0]) => getTableConfig(t);

describe('price-file tables (Drizzle schema)', () => {
  it('has the seven Layer 1 tables under their SQL names', () => {
    expect([ingestRuns, sourceFiles, storePrices, chainItems, storePriceState, fitnessResults, chainSource].map((t) => cfg(t).name)).toEqual([
      'ingest_runs',
      'source_files',
      'store_prices',
      'chain_items',
      'store_price_state',
      'fitness_results',
      'chain_source',
    ]);
  });

  it('keys store_prices by (store, barcode), indexes the barcode and cascades store deletion', () => {
    const c = cfg(storePrices);
    expect(c.primaryKeys[0].columns.map((col) => col.name)).toEqual(['store_id', 'barcode']);
    expect(c.indexes.map((i) => i.config.name)).toEqual(['store_prices_barcode_idx']);
    expect(c.foreignKeys[0].onDelete).toBe('cascade');
    expect(c.columns.find((col) => col.name === 'price')?.notNull).toBe(true);
  });

  it('keeps one row per chain and barcode in chain_items', () => {
    expect(cfg(chainItems).primaryKeys[0].columns.map((col) => col.name)).toEqual(['chain_id', 'barcode']);
  });

  it('names each source file once per chain', () => {
    const uq = cfg(sourceFiles).indexes.find((i) => i.config.name === 'source_files_name_uq');
    expect(uq?.config.unique).toBe(true);
    expect(uq?.config.columns.map((col) => ('name' in col ? col.name : ''))).toEqual(['chain_id', 'file_name']);
  });

  it('starts a chain unpinned, with no passing streak and no agreement result', () => {
    const cols = Object.fromEntries(cfg(chainSource).columns.map((col) => [col.name, col]));
    expect(cols.pinned.default).toBe(false);
    expect(cols.pass_streak.default).toBe(0);
    expect(cols.agreement_passed_at.notNull).toBe(false);
  });
});
