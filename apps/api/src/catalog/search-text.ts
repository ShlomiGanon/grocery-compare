import type { Database } from 'better-sqlite3';
import { normalizeProductName } from './normalize-name';
import { cleanSearch } from './registry';

/** bump when normalizeProductName or buildSearchText changes: every product's search_text is rebuilt once at the next start */
export const SEARCH_TEXT_VERSION = '2';
const STATE_KEY = 'search_text_version';
const MAX_CHARS = 500;

/** the query form of a search string: the same steps as the index (Layer 2, section 2) */
export const searchForm = (s: string) => cleanSearch(normalizeProductName(s));

/**
 * A product's `search_text`: its registry name and brand plus every distinct chain name of its aliases, each normalized, words not
 * repeated, at most 500 characters. A chain's own spelling ("גבינת קוטג' 5% 250 גרם") then finds the product too.
 */
export function buildSearchText(nameHe: string, brand: string | null, chainNames: readonly string[] = []): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of [`${nameHe} ${brand ?? ''}`, ...chainNames])
    for (const w of searchForm(part).split(' '))
      if (w && !seen.has(w)) {
        seen.add(w);
        out.push(w);
      }
  let s = out.join(' ');
  if (s.length > MAX_CHARS) s = s.slice(0, s.lastIndexOf(' ', MAX_CHARS) > 0 ? s.lastIndexOf(' ', MAX_CHARS) : MAX_CHARS);
  return s;
}

/** rebuilds these products' search_text from their names and aliases (the FTS triggers keep products_fts in step) */
export function refreshSearchText(raw: Database, productIds: readonly string[]): number {
  const get = raw.prepare('SELECT name_he AS name, brand FROM products WHERE id = ?');
  const names = raw.prepare('SELECT DISTINCT chain_name FROM product_aliases WHERE product_id = ? ORDER BY chain_name').pluck();
  const set = raw.prepare('UPDATE products SET search_text = ? WHERE id = ? AND search_text <> ?');
  let changed = 0;
  raw.transaction(() => {
    for (const id of productIds) {
      const p = get.get(id) as { name: string; brand: string | null } | undefined;
      if (!p) continue;
      const text = buildSearchText(p.name, p.brand, names.all(id) as string[]);
      changed += set.run(text, id, text).changes;
    }
  })();
  return changed;
}

/** once per SEARCH_TEXT_VERSION: rebuild every product's search_text (a few thousand rows today: well under a second) */
export function reindexSearchTextIfNeeded(raw: Database): number | null {
  const cur = raw.prepare('SELECT value FROM sync_state WHERE key = ?').pluck().get(STATE_KEY) as string | undefined;
  if (cur === SEARCH_TEXT_VERSION) return null;
  const ids = raw.prepare('SELECT id FROM products').pluck().all() as string[];
  const changed = refreshSearchText(raw, ids);
  raw
    .prepare("INSERT INTO sync_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
    .run(STATE_KEY, SEARCH_TEXT_VERSION);
  return changed;
}
