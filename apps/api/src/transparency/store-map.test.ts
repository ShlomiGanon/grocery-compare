import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/database';
import { freshDb } from '../test/context';
import { FileStoreMapRepository } from './store-map';
import type { TransparencyStoresFile } from './stores';

const VIC = '7290696200003';
const chain = (stores: Record<string, string[]>, manual: Record<string, string[]> = {}) => ({ name: 'ויקטורי', fileStores: 3, dbStores: 3, matchedDbStores: 2, stores, manual, unmatched: [] });
const file = (stores: Record<string, string[]>, manual: Record<string, string[]> = {}): TransparencyStoresFile => ({ generated: '2026-12-08', chains: { [VIC]: chain(stores, manual) } });
const NOW = new Date('2026-12-09T05:00:00Z');

let h: DbHandle;
let map: FileStoreMapRepository;
beforeEach(() => {
  h = freshDb();
  map = new FileStoreMapRepository(h.raw);
});
afterEach(() => h.close());

describe('file_store_map (Layer 2, section 1)', () => {
  it('seeded from the JSON file: the same pairs, with the manual ones marked', () => {
    const seed = file({ '75': ['s1', 's1b'], '76': ['s2'], '80': ['s9'] }, { '80': ['s9'] });
    expect(map.seed(seed, NOW)).toEqual({ auto: 3, manual: 1 });
    expect(map.asMappingFile(seed).chains[VIC].stores).toEqual(seed.chains[VIC].stores);
    expect(h.raw.prepare("SELECT file_store_id || ':' || store_id FROM file_store_map WHERE source = 'manual'").pluck().all()).toEqual(['80:s9']);
  });

  it('a new seed replaces the auto pairs of the chains it lists; manual pairs win for their file store; other chains are kept', () => {
    map.seed({ generated: 'x', chains: { [VIC]: chain({ '75': ['s1'], '76': ['s2'] }), other: chain({ '1': ['o1'] }) } }, NOW);
    map.seed(file({ '75': ['s1', 's3'], '77': ['s4'] }, { '76': ['s2x'] }), NOW);
    expect(Object.fromEntries(map.stores().get(VIC)!)).toEqual({ '75': ['s1', 's3'], '76': ['s2x'], '77': ['s4'] });
    expect(Object.fromEntries(map.stores().get('other')!)).toEqual({ '1': ['o1'] });
  });

  it('a broken or missing JSON file (no chains) keeps the last map', () => {
    map.seed(file({ '75': ['s1'] }), NOW);
    const empty = { generated: '', chains: {} };
    map.seed(empty, NOW);
    expect(map.asMappingFile(empty).chains[VIC].stores).toEqual({ '75': ['s1'] });
  });
});
