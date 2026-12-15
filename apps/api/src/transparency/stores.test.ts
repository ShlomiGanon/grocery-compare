import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { looseKey, matchChainStores, parseStoresFile, type TransparencyStoresFile } from './stores';

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../data/transparency-stores.json');
const mapping = JSON.parse(readFileSync(FILE, 'utf8')) as TransparencyStoresFile;

/** the Phase 10 spike's name-only match rates (docs/TRANSPARENCY_NOTES.md): the generated mapping must never fall below them */
const SPIKE_RATE: Record<string, number> = {
  '7290027600007': 92.1, // Shufersal
  '7290058140886': 95.9, // Rami Levy
  '7290055700007': 96.6, // Carrefour
  '7290696200003': 98.5, // Victory
};

describe('data/transparency-stores.json (chain file store → DB stores)', () => {
  for (const [chainId, spike] of Object.entries(SPIKE_RATE)) {
    const c = mapping.chains[chainId];
    const rate = c ? Math.round((c.matchedDbStores / c.dbStores) * 1000) / 10 : 0;
    it(`${c?.name ?? chainId}: ${c?.matchedDbStores} of ${c?.dbStores} DB stores matched = ${rate} % (spike ${spike} %)`, () => {
      expect(c).toBeDefined();
      expect(rate).toBeGreaterThanOrEqual(spike);
      // the counts agree with the pairs listed
      const listed = new Set(Object.values(c.stores).flat());
      expect(listed.size).toBe(c.matchedDbStores);
      expect(c.dbStores - c.matchedDbStores).toBe(c.unmatched.length);
    });
  }

  it('no DB store is fed by two file stores; every hand-checked pair is in the mapping', () => {
    for (const c of Object.values(mapping.chains)) {
      const seen = new Map<string, string>();
      for (const [fid, ids] of Object.entries(c.stores))
        for (const id of ids) {
          expect(seen.get(id), `DB store ${id} of ${c.name}`).toBeUndefined();
          seen.set(id, fid);
        }
      for (const [fid, ids] of Object.entries(c.manual)) for (const id of ids) expect(c.stores[fid]).toContain(id);
    }
  });
});

describe('store matching rules', () => {
  const chain = '7290058140886';
  const file = [
    { fileStoreId: '733', name: 'בן יהודה תל אביב', address: 'בן יהודה 23', city: '5000' },
    { fileStoreId: '737', name: 'בן יהודה תל אביב', address: 'בן יהודה 174', city: '5000' },
    { fileStoreId: '24', name: 'נתניה פולג', address: 'המחקר 3', city: '7400' },
    { fileStoreId: '10', name: 'רמי לוי תלפיות', address: 'יד חרוצים', city: '3000' },
  ];
  it('ignores chain words, spaces and punctuation; same-name branches are told apart by address; a renamed branch falls back to its address', () => {
    const m = matchChainStores(chain, file, [
      { id: '489', name: 'בן יהודה תל אביב', address: 'בן יהודה 23', city: 'תל אביב - יפו' },
      { id: '493', name: 'בן יהודה  תל-אביב', address: 'בן יהודה 174', city: 'תל אביב - יפו' },
      { id: '415', name: 'נתניה', address: 'המחקר 3', city: 'נתניה' },
      { id: '500', name: 'תלפיות', address: '', city: 'ירושלים' },
      { id: '999', name: 'סגור', address: 'אין 1', city: 'אילת' },
    ]);
    expect(m.stores).toEqual({ '733': ['489'], '737': ['493'], '24': ['415'], '10': ['500'] });
    expect(m).toMatchObject({ byName: 3, byAddress: 1, manual: 0, matchedDbStores: 4 });
    expect(m.unmatchedDb.map((d) => d.id)).toEqual(['999']);
  });

  it('a hand-checked pair wins over the rules, and a pair naming a file store that no longer exists is ignored', () => {
    const m = matchChainStores(chain, file, [{ id: '489', name: 'בן יהודה תל אביב', address: 'בן יהודה 23', city: '' }], { '737': ['489'], '1': ['489'] });
    expect(m.stores).toEqual({ '737': ['489'] });
    expect(m.manual).toBe(1);
  });

  it('looseKey: "דילאשדוד- הרצל" and "דיל אשדוד - הרצל" are the same branch', () => {
    expect(looseKey('דילאשדוד- הרצל')).toBe(looseKey('דיל אשדוד - הרצל'));
    expect(looseKey('שופרסל דיל אשדוד', ['שופרסל'])).toBe(looseKey('דיל אשדוד'));
  });
});

describe('Stores file parsing', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Root><ChainId>7290058140886</ChainId><SubChains><SubChain><Stores>
    <Store><StoreId>024</StoreId><StoreName>נתניה פולג</StoreName><Address>המחקר 3</Address><City>7400</City></Store>
    <Store><StoreID>733</StoreID><StoreName>בן יהודה &quot;תל אביב&quot;</StoreName><Address>בן יהודה 23</Address><City>5000</City></Store>
    </Stores></SubChain></SubChains></Root>`;
  const want = [
    { fileStoreId: '24', name: 'נתניה פולג', address: 'המחקר 3', city: '7400' },
    { fileStoreId: '733', name: 'בן יהודה "תל אביב"', address: 'בן יהודה 23', city: '5000' },
  ];
  it('UTF-16LE with BOM, plain (Rami Levy, Carrefour)', async () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.replace('UTF-8', 'UTF-16'), 'utf16le')]);
    expect(await parseStoresFile(bytes)).toEqual(want);
  });
  it('gzip, UTF-8 with BOM (Shufersal), read in small chunks', async () => {
    const gz = gzipSync(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(xml, 'utf8')]));
    async function* chunks() {
      for (let i = 0; i < gz.length; i += 7) yield gz.subarray(i, i + 7);
    }
    expect(await parseStoresFile(chunks())).toEqual(want);
  });
});
