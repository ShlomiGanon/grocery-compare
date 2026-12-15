import type { Database } from 'better-sqlite3';
import type { TransparencyStoresFile } from './stores';

/**
 * The map from a chain's file store numbers to DB stores, in the database (docs/PHASE11_LAYER2_DESIGN.md, section 1).
 * data/transparency-stores.json stays the seed and the manual-override file: at start, each chain listed in it gets its `auto` rows
 * replaced by the file's pairs, and the file's hand-checked `manual` pairs are kept as `manual`. Every reader (the promotions
 * ingest, the price-file ingest, indexing) takes the map from here, so they all see the same one.
 */
export class FileStoreMapRepository {
  constructor(private raw: Database) {}

  /** loads the JSON map: per chain in it, the auto rows are replaced and the manual pairs upserted (one transaction) */
  seed(file: TransparencyStoresFile, now: Date): { auto: number; manual: number } {
    const at = now.toISOString();
    const del = this.raw.prepare("DELETE FROM file_store_map WHERE chain_id = ? AND source = 'auto'");
    const delManual = this.raw.prepare("DELETE FROM file_store_map WHERE chain_id = ? AND file_store_id = ? AND source = 'manual'");
    const ins = this.raw.prepare(
      `INSERT INTO file_store_map (chain_id, file_store_id, store_id, source, matched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (chain_id, file_store_id, store_id) DO UPDATE SET source = excluded.source,
         matched_at = CASE WHEN file_store_map.source = excluded.source THEN file_store_map.matched_at ELSE excluded.matched_at END`,
    );
    const out = { auto: 0, manual: 0 };
    this.raw.transaction(() => {
      for (const [chainId, c] of Object.entries(file.chains)) {
        del.run(chainId);
        const manual = c.manual ?? {};
        for (const [fid, ids] of Object.entries(manual)) {
          delManual.run(chainId, fid);
          for (const id of ids) {
            ins.run(chainId, fid, id, 'manual', at);
            out.manual++;
          }
        }
        for (const [fid, ids] of Object.entries(c.stores ?? {})) {
          if (manual[fid]) continue; // a hand-checked pair wins for its file store
          for (const id of ids) {
            ins.run(chainId, fid, id, 'auto', at);
            out.auto++;
          }
        }
      }
    })();
    return out;
  }

  /** chain id → file store id → DB store ids (a file store with manual rows uses only those) */
  stores(): Map<string, Map<string, string[]>> {
    const rows = this.raw.prepare('SELECT chain_id AS chainId, file_store_id AS fid, store_id AS storeId, source FROM file_store_map ORDER BY chain_id, file_store_id, store_id').all() as Array<{ chainId: string; fid: string; storeId: string; source: 'auto' | 'manual' }>;
    const manualFids = new Set(rows.filter((r) => r.source === 'manual').map((r) => `${r.chainId}|${r.fid}`));
    const out = new Map<string, Map<string, string[]>>();
    for (const r of rows) {
      if (r.source === 'auto' && manualFids.has(`${r.chainId}|${r.fid}`)) continue;
      const chain = out.get(r.chainId) ?? out.set(r.chainId, new Map()).get(r.chainId)!;
      (chain.get(r.fid) ?? chain.set(r.fid, []).get(r.fid)!).push(r.storeId);
    }
    return out;
  }

  /** the map in the JSON file's shape, for the readers that take it: the file's descriptive fields, the pairs from the table */
  asMappingFile(seed: TransparencyStoresFile): TransparencyStoresFile {
    const table = this.stores();
    const chains: TransparencyStoresFile['chains'] = {};
    for (const chainId of new Set([...Object.keys(seed.chains), ...table.keys()])) {
      const base = seed.chains[chainId] ?? { name: chainId, fileStores: 0, dbStores: 0, matchedDbStores: 0, stores: {}, manual: {}, unmatched: [] };
      chains[chainId] = { ...base, stores: Object.fromEntries(table.get(chainId) ?? new Map()) };
    }
    return { generated: seed.generated, chains };
  }
}
