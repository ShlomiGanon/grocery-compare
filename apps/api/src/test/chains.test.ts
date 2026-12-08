import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { CHAIN_REGISTRY, ChainRegistrySchema, contrastRatio, matchChain, normalizeChainText, resolveChainColor } from '@grocery/shared';

const registry = ChainRegistrySchema.parse(JSON.parse(readFileSync(resolve(__dirname, '../../../../data/chains.json'), 'utf8')));
const ids = Object.keys(registry.chains);

describe('chain registry (data/chains.json)', () => {
  it('has 37 chains and parses', () => {
    expect(ids).toHaveLength(37);
  });

  it('every alias belongs to one chain only', () => {
    const seen = new Map<string, string>();
    for (const [id, c] of Object.entries(registry.chains))
      for (const a of c.aliases) {
        const n = normalizeChainText(a);
        expect(seen.get(n), `alias "${a}" of ${id} also on ${seen.get(n)}`).toBeUndefined();
        seen.set(n, id);
      }
  });

  it('both colours come in pairs with contrast >= 4.5:1, in light and dark (tokens resolved)', () => {
    for (const [id, c] of Object.entries(registry.chains)) {
      for (const [col, on] of [['color', 'color_on'], ['color2', 'color2_on']] as const) {
        expect(c[col] === null, `${id}: ${col} and ${on} are set together`).toBe(c[on] === null);
        if (c[col] && c[on])
          for (const mode of ['light', 'dark'] as const)
            expect(contrastRatio(resolveChainColor(c[col]!, mode), resolveChainColor(c[on]!, mode)), `${id} ${col} ${mode}`).toBeGreaterThanOrEqual(4.5);
      }
      // a chain has both colours or neither
      expect(c.color === null, `${id}: color and color2 are set together`).toBe(c.color2 === null);
    }
  });

  it('every major chain has both colours (Zol uBegadol: neutral tokens), and no logo is approved yet', () => {
    for (const [id, c] of Object.entries(registry.chains)) {
      if (c.major) expect(c.color, id).not.toBeNull();
      expect(c.logo, id).toBeNull();
    }
    expect(registry.chains['7290058173198']).toMatchObject({ color: '--secondary-label', color2: '--secondary-label' });
    expect(registry.chains['7290058140886']).toMatchObject({ color: '#1579F2', color2: '#E61E25' });
  });

  it('the web app reads the same registry (CHAIN_REGISTRY from @grocery/shared)', () => {
    expect(CHAIN_REGISTRY).toEqual(registry);
  });

  it('a demo chain mirrors the brand fields of its real chain', () => {
    for (const [id, c] of Object.entries(registry.chains)) {
      if (!c.same_as) continue;
      const real = registry.chains[c.same_as];
      expect(real, id).toBeDefined();
      for (const k of ['name_he', 'name_en', 'major', 'color', 'color_on', 'color2', 'color2_on', 'logo'] as const) expect(c[k], `${id}.${k}`).toEqual(real![k]);
    }
  });

  it('the major chains named by the owner are major', () => {
    const majors = new Set(Object.values(registry.chains).filter((c) => c.major && !c.demo).map((c) => c.name_en));
    for (const n of ['Shufersal', 'Rami Levy', 'Victory', 'Yochananof', 'Osher Ad', 'Carrefour', 'Tiv Taam', 'Hazi Hinam', 'Machsanei HaShuk', 'Keshet Teamim'])
      expect(majors.has(n), n).toBe(true);
  });
});

describe('matchChain', () => {
  it('resolves by chain id first, even when the name points elsewhere', () => {
    const m = matchChain(registry, { chainId: '7290027600007', storeName: 'רמי לוי תלפיות' });
    expect(m).toMatchObject({ id: '7290027600007', via: 'id', name_en: 'Shufersal' });
  });

  it('falls back to aliases (whole words, punctuation-insensitive) when the id is unknown', () => {
    expect(matchChain(registry, { chainId: 'unknown', storeName: 'סופרפארם אופטיק אילת' }).id).toBe('7290172900007');
    expect(matchChain(registry, { storeName: 'סופר-פארם קניון הראל' }).id).toBe('7290172900007');
    expect(matchChain(registry, { chainName: 'יינות ביתן' }).id).toBe('7290055700007');
    expect(matchChain(registry, { chainName: 'Rami Levy' })).toMatchObject({ id: '7290058140886', via: 'alias' });
    expect(matchChain(registry, { storeName: 'וולט מרקט | רעננה' }).id).toBe('7290058249350');
    // part of a word is not a match: "בילו וולט" is a Keshet Teamim branch, not Wolt Market
    expect(matchChain(registry, { storeName: 'בילו וולט' }).via).toBe('generic');
  });

  it('returns generic (no colour, no logo) with the given name as the label', () => {
    expect(matchChain(registry, { chainId: 'x', chainName: 'מכולת השכונה' })).toEqual({
      id: null, via: 'generic', name_he: 'מכולת השכונה', name_en: null, major: false, color: null, color_on: null, color2: null, color2_on: null, logo: null,
    });
    expect(matchChain(registry, {}).via).toBe('generic');
  });
});

const dbPath = resolve(__dirname, '../../data/grocery.db');

// The checks below need the real branch list. scripts/setup-windows.bat creates the demo database at the same path (55
// stores of 6 chains), so a file alone is not enough: only a database that went through a real store sync has the
// stores_synced_at markers (the demo sync never writes them; see db/demo-guard.ts).
function hasRealStoreSync(): boolean {
  if (!existsSync(dbPath)) return false;
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const t = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_state'").get();
    return t !== undefined && db.prepare("SELECT 1 FROM sync_state WHERE key LIKE 'stores_synced_at%' LIMIT 1").get() !== undefined;
  } finally {
    db.close();
  }
}

// describe.skipIf still runs the describe body while collecting, so the database is opened only when it holds real data
const hasDb = hasRealStoreSync();
function readDb() {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  const chains = db.prepare('SELECT id, name_he FROM chains').all() as Array<{ id: string; name_he: string }>;
  const stores = db.prepare('SELECT DISTINCT chain_id, name FROM stores').all() as Array<{ chain_id: string; name: string }>;
  db.close();
  return { chains, stores };
}

describe.skipIf(!hasDb)('matchChain over grocery.db (real store sync only)', () => {
  const { chains, stores } = hasDb ? readDb() : { chains: [], stores: [] };
  const byId = new Map(chains.map((c) => [c.id, c]));

  it('the registry has exactly the chains of the database', () => {
    expect(chains).toHaveLength(37);
    expect([...ids].sort()).toEqual(chains.map((c) => c.id).sort());
  });

  it('every chain resolves by id, and by its database name when the id is unknown', () => {
    for (const c of chains) {
      expect(matchChain(registry, { chainId: c.id, chainName: c.name_he }).id).toBe(c.id);
      const byName = matchChain(registry, { chainName: c.name_he });
      // the alias owner, or a chain of the same brand (KT Market has four ids), or generic for a chain with no alias in its name
      if (byName.id !== null) expect(registry.chains[byName.id]!.name_en, c.id).toBe(registry.chains[c.id]!.name_en);
    }
  });

  it('every distinct store name resolves to its own chain by id', () => {
    expect(stores.length).toBeGreaterThan(1000);
    for (const s of stores) expect(matchChain(registry, { chainId: s.chain_id, storeName: s.name }).id).toBe(s.chain_id);
  });

  it('by store name alone, no store resolves to a different brand', () => {
    const wrong: string[] = [];
    let resolved = 0;
    for (const s of stores) {
      const m = matchChain(registry, { storeName: s.name });
      if (m.id === null) continue;
      resolved++;
      if (registry.chains[m.id]!.name_en !== registry.chains[s.chain_id]!.name_en) wrong.push(`${s.name} (${byId.get(s.chain_id)?.name_he}) -> ${m.name_en}`);
    }
    expect(wrong).toEqual([]);
    // store names that carry the chain name (Super-Pharm, Carrefour, City Market, Wolt Market, Super Yuda, KT Market...) do resolve
    expect(resolved).toBeGreaterThan(400);
  });
});
