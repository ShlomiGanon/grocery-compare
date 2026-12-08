import { afterEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/database';
import { freshDb } from '../test/context';
import { PackSizeRepository } from './pack-sizes';

const NOW = new Date('2026-12-08T10:00:00Z');
let h: DbHandle;
afterEach(() => h.close());

function repo() {
  h = freshDb();
  h.raw.prepare("INSERT INTO chains (id, name_he) VALUES ('a', 'a'), ('b', 'b')").run();
  const item = h.raw.prepare('INSERT INTO chain_items (chain_id, barcode, name, unit_of_measure, quantity, is_weighted, internal_code, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const at = NOW.toISOString();
  item.run('a', '7290000000001', 'חלב', 'מ"ל', 1000, 0, 0, at, at);
  item.run('b', '7290000000001', 'חלב', 'ליטר', 2, 0, 0, at, at); // a later chain: the first chain's row is read
  item.run('a', '7290000000002', 'עגבניה', 'ק"ג', 1, 1, 0, at, at); // weighted: no pack size
  item.run('a', '7290000000003', 'פריט פנימי', 'גרם', 500, 0, 1, at, at); // an internal code is not this barcode
  item.run('a', '7290000000004', 'סבון', 'יחידה', 6, 0, 0, at, at); // units: no size to normalize by
  return new PackSizeRepository(h.raw);
}

describe('PackSizeRepository (Phase 11 Layer 3, D-45)', () => {
  it('reads kept product-details answers first, then the chains\' files; never a weighted item, an internal code or a unit count', () => {
    const r = repo();
    expect(r.local([])).toEqual(new Map());
    const got = r.local(['7290000000001', '7290000000002', '7290000000003', '7290000000004', '7290000000009']);
    expect([...got]).toEqual([['7290000000001', { value: 1, unit: 'l' }]]);
  });

  it('a kept answer wins over the files, and a kept "no size" is an answer too', () => {
    const r = repo();
    r.put('7290000000001', { value: 0.95, unit: 'l' }, NOW);
    r.put('7290000000009', null, NOW);
    expect(r.local(['7290000000001', '7290000000009', '7290000000001'])).toEqual(
      new Map<string, unknown>([
        ['7290000000001', { value: 0.95, unit: 'l' }],
        ['7290000000009', null],
      ]),
    );
    // put replaces
    r.put('7290000000009', { value: 0.5, unit: 'kg' }, new Date(NOW.getTime() + 1000));
    expect(r.local(['7290000000009']).get('7290000000009')).toEqual({ value: 0.5, unit: 'kg' });
    expect(h.raw.prepare("SELECT fetched_at FROM pack_sizes WHERE barcode = '7290000000009'").pluck().get()).toBe(new Date(NOW.getTime() + 1000).toISOString());
  });
});
