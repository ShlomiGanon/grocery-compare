import { decodeFile, leaves, records } from './xml';

/** a store as the chain's Stores file lists it */
export interface FileStore {
  fileStoreId: string;
  name: string;
  address: string;
  /** a town name, or a numeric town code (Shufersal) */
  city: string;
}

export interface DbStore {
  id: string;
  name: string;
  address: string;
  city: string;
}

/** a Stores file (any of the chains' encodings, gzip or plain) → its stores; store numbers without leading zeros */
export async function parseStoresFile(bytes: Uint8Array | AsyncIterable<Uint8Array>): Promise<FileStore[]> {
  const out: FileStore[] = [];
  for await (const node of records(decodeFile(bytes), 'Store')) {
    const l = leaves(node);
    const id = l.storeid ?? '';
    if (!/^\d+$/.test(id)) continue;
    out.push({ fileStoreId: String(Number(id)), name: l.storename ?? '', address: l.address ?? '', city: l.city ?? '' });
  }
  return out;
}

/** the words a chain puts in front of its branch names, which PriceIL keeps or drops inconsistently */
const CHAIN_WORDS: Record<string, string[]> = {
  '7290027600007': ['שופרסל'],
  '7290058140886': ['רמי לוי', 'רמי'],
  '7290055700007': ['קרפור', 'carrefour'],
  '7290696200003': ['ויקטורי'],
};

/** spelling-insensitive key: no quotes, punctuation or spaces ("דילאשדוד- הרצל" = "דיל אשדוד - הרצל"), lower case */
export const looseKey = (s: string, words: string[] = []) => {
  let t = ` ${s.toLowerCase().replace(/["'`״׳]/g, '').replace(/[-–_,.()/\\@]/g, ' ').replace(/\s+/g, ' ')} `;
  for (const w of words) t = t.split(` ${w} `).join(' ');
  return t.replace(/\s+/g, '');
};

export interface ChainMatch {
  /** file store id → DB store ids (PriceIL lists some branches twice, so one file store can feed two rows) */
  stores: Record<string, string[]>;
  matchedDbStores: number;
  byName: number;
  byAddress: number;
  manual: number;
  unmatchedDb: DbStore[];
}

/**
 * Pairs a chain's DB stores with its file stores: by branch name (chain words, spaces and punctuation ignored); several file stores
 * with that name are told apart by address; a name with no file store falls back to a unique address match. `manual` (file store id
 * → DB ids) wins over both, for renamed branches no rule can pair.
 */
export function matchChainStores(chainId: string, fileStores: FileStore[], dbStores: DbStore[], manual: Record<string, string[]> = {}): ChainMatch {
  const words = CHAIN_WORDS[chainId] ?? [];
  const byName = new Map<string, FileStore[]>();
  const byAddr = new Map<string, FileStore[]>();
  const fileIds = new Set(fileStores.map((f) => f.fileStoreId));
  for (const f of fileStores) {
    const n = looseKey(f.name, words);
    byName.set(n, [...(byName.get(n) ?? []), f]);
    const a = looseKey(f.address);
    if (a.length >= 4) byAddr.set(a, [...(byAddr.get(a) ?? []), f]);
  }
  const stores: Record<string, string[]> = {};
  const add = (fid: string, dbId: string) => {
    const l = (stores[fid] ??= []);
    if (!l.includes(dbId)) l.push(dbId);
  };
  const manualDb = new Map<string, string>();
  for (const [fid, ids] of Object.entries(manual)) for (const id of ids) if (fileIds.has(fid)) manualDb.set(id, fid);

  let nName = 0, nAddr = 0, nManual = 0;
  const unmatchedDb: DbStore[] = [];
  for (const d of dbStores) {
    const m = manualDb.get(d.id);
    if (m) {
      add(m, d.id);
      nManual++;
      continue;
    }
    const named = byName.get(looseKey(d.name, words)) ?? [];
    const addr = looseKey(d.address);
    let pick: FileStore | undefined;
    if (named.length === 1) pick = named[0];
    else if (named.length > 1) {
      const same = named.filter((f) => looseKey(f.address) === addr);
      if (same.length === 1) pick = same[0];
    }
    if (pick) {
      add(pick.fileStoreId, d.id);
      nName++;
      continue;
    }
    const at = addr.length >= 4 ? (byAddr.get(addr) ?? []) : [];
    if (at.length === 1) {
      add(at[0].fileStoreId, d.id);
      nAddr++;
      continue;
    }
    unmatchedDb.push(d);
  }
  for (const l of Object.values(stores)) l.sort();
  return { stores, matchedDbStores: nName + nAddr + nManual, byName: nName, byAddress: nAddr, manual: nManual, unmatchedDb };
}

/** data/transparency-stores.json */
export interface TransparencyStoresFile {
  generated: string;
  chains: Record<
    string,
    {
      name: string;
      fileStores: number;
      dbStores: number;
      matchedDbStores: number;
      /** file store id → DB store ids */
      stores: Record<string, string[]>;
      /** hand-checked pairs for renamed branches: file store id → DB store ids */
      manual: Record<string, string[]>;
      /** DB stores with no file store (closed, or not publishing), for review */
      unmatched: string[];
    }
  >;
}
