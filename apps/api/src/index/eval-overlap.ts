import type { Database } from 'better-sqlite3';
import type { ProductRegistry } from '../catalog/registry';
import { normalizeGtin } from '../providers/normalize/canonical';

/**
 * The eval-basket measurement (docs/PHASE11_LAYER2_DESIGN.md, section 7) over a database a shadow run filled from the chains' files:
 * per chain, the share of the eval baskets' barcodes on the shelf of its median store (by that share), and over all chains, the share
 * of eval items whose name search finds the right product in the top 5. No network: the files came in through Layer 1.
 */

export const SHELF_MIN = 0.75; // the C3 threshold
export const RECALL_MIN = 0.9;

export interface EvalItem {
  barcode: string;
  name: string;
}

export interface OverlapReport {
  chains: Array<{ chainId: string; stores: number; medianStore: string | null; shelf: number }>;
  search: { items: number; known: number; found: number; recall: number | null; misses: string[] };
  ok: boolean;
}

export async function evalOverlap(raw: Database, registry: Pick<ProductRegistry, 'search'>, items: readonly EvalItem[]): Promise<OverlapReport> {
  const codes = [...new Set(items.map((i) => i.barcode))];
  const chains = raw.prepare('SELECT chain_id AS chainId, group_concat(store_id) AS ids FROM store_price_state GROUP BY chain_id ORDER BY chain_id').all() as Array<{ chainId: string; ids: string }>;
  const has = raw.prepare('SELECT 1 FROM store_prices WHERE store_id = ? AND barcode = ?').pluck();
  const out: OverlapReport = { chains: [], search: { items: 0, known: 0, found: 0, recall: null, misses: [] }, ok: true };
  for (const c of chains) {
    const per = c.ids
      .split(',')
      .map((id) => ({ id, share: codes.length ? codes.filter((b) => has.get(id, b)).length / codes.length : 0 }))
      .sort((a, b) => a.share - b.share || a.id.localeCompare(b.id));
    const med = per[Math.floor((per.length - 1) / 2)];
    out.chains.push({ chainId: c.chainId, stores: per.length, medianStore: med?.id ?? null, shelf: med?.share ?? 0 });
    if (!med || med.share < SHELF_MIN) out.ok = false;
  }
  // the product of an eval barcode: its GTIN, or the alias a chain or PriceIL knows it by
  const byGtin = raw.prepare('SELECT id FROM products WHERE gtin = ? AND merged_into IS NULL').pluck();
  const byAlias = raw.prepare("SELECT product_id FROM product_aliases WHERE chain_item_code IN (?, ?) ORDER BY chain_id = 'priceil' LIMIT 1").pluck();
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.barcode)) continue;
    seen.add(it.barcode);
    out.search.items++;
    const gtin = normalizeGtin(it.barcode);
    const product = ((gtin && byGtin.get(gtin)) || byAlias.get(it.barcode, `b:${it.barcode}`)) as string | undefined;
    if (!product) continue;
    out.search.known++;
    if ((await registry.search(it.name, 5)).some((p) => p.id === product)) out.search.found++;
    else out.search.misses.push(it.barcode);
  }
  out.search.recall = out.search.known ? out.search.found / out.search.known : null;
  if (out.search.recall === null || out.search.recall < RECALL_MIN) out.ok = false;
  return out;
}
