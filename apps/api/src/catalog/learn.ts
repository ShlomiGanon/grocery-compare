import type { Database } from 'better-sqlite3';
import { matchKey, normalizeGtin, normalizeUnit } from '../providers/normalize/canonical';
import { newProductId } from './registry';
import { refreshSearchText } from './search-text';

/**
 * The product registry learns from the chains' files (docs/PHASE11_LAYER2_DESIGN.md, section 1). After each Layer 1 pass, a chain's
 * `chain_items` rows seen since its watermark are matched into the registry, in transactions of 1,000:
 *
 * - a barcode (8–14 digits, not an internal code) lands on the product that already has it: its GTIN, an alias of this chain, or the
 *   barcode PriceIL knows it by (`b:<barcode>`); otherwise a new product is created with that GTIN. Alias `(chain, barcode)`.
 * - an internal code (the chain's own: weighted produce, bakery, deli), or a code too short to be a barcode, is its own product per
 *   chain (not merged across chains, D-16). Alias `(chain, i:<code>)`.
 *
 * The first chain to introduce a product names it, and names never change. Pack size and brand only fill gaps. New products get the
 * category `כללי` (the files carry none). Re-learning the same rows changes nothing. The watermark moves only when the whole chain
 * has been learned, so an interrupted learn starts again from the same place.
 */

export const FILES_CATEGORY = 'כללי';
const PRICEIL = 'priceil';
const MAX_REDIRECTS = 20;

export interface ChainItemRow {
  barcode: string;
  name: string;
  manufacturer: string | null;
  unitOfMeasure: string | null;
  quantity: number | null;
  isWeighted: number;
  internalCode: number;
  lastSeen: string;
}

export interface LearnReport {
  chainId: string;
  rows: number;
  /** products this pass created */
  products: number;
  /** aliases this pass created */
  aliases: number;
  learnedThrough: string | null;
}

/** pack size from the file's quantity and unit, when it is a weight or a volume (g→kg, ml→l); null otherwise */
export function packSize(quantity: number | null, unit: string | null): { value: number; unit: 'kg' | 'l' } | null {
  if (!(quantity && quantity > 0) || !unit) return null;
  const word = unit.replace(/[\d.,]+/g, ' ').trim().split(/\s+/)[0] ?? '';
  const n = normalizeUnit(quantity, word);
  return n.unit === 'unit' ? null : { value: Math.round(n.value * 1e6) / 1e6, unit: n.unit };
}

/** the registry alias code of a chain's item: its barcode, or `i:<code>` for an internal code or one too short to be a barcode */
export function aliasCodeOf(barcode: string, internal: boolean): { gtin: string | null; code: string } {
  const gtin = internal ? null : normalizeGtin(barcode);
  return { gtin, code: gtin ? barcode : `i:${barcode}` };
}

export class RegistryLearner {
  private q;

  constructor(
    private raw: Database,
    private opts: { batch?: number } = {},
  ) {
    const r = raw;
    this.q = {
      state: r.prepare('SELECT learned_through FROM registry_learn_state WHERE chain_id = ?').pluck(),
      rows: r.prepare(
        `SELECT barcode, name, manufacturer, unit_of_measure AS unitOfMeasure, quantity, is_weighted AS isWeighted, internal_code AS internalCode, last_seen AS lastSeen
         FROM chain_items WHERE chain_id = ? AND last_seen > ? ORDER BY last_seen, barcode`,
      ),
      alias: r.prepare('SELECT product_id FROM product_aliases WHERE chain_id = ? AND chain_item_code = ?').pluck(),
      byGtin: r.prepare('SELECT id FROM products WHERE gtin = ?').pluck(),
      mergedInto: r.prepare('SELECT merged_into FROM products WHERE id = ?').pluck(),
      insertProduct: r.prepare(
        `INSERT INTO products (id, gtin, name_he, brand, category, size_value, size_unit, is_weighted, match_key, search_text)
         VALUES (@id, @gtin, @name, @brand, @category, @sizeValue, @sizeUnit, @weighted, @matchKey, @searchText)`,
      ),
      insertAlias: r.prepare(
        `INSERT INTO product_aliases (chain_id, chain_item_code, product_id, chain_name) VALUES (?, ?, ?, ?)
         ON CONFLICT (chain_id, chain_item_code) DO UPDATE SET chain_name = excluded.chain_name, last_seen = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE product_aliases.chain_name <> excluded.chain_name`,
      ),
      fillSize: r.prepare('UPDATE products SET size_value = ?, size_unit = ? WHERE id = ? AND size_value IS NULL AND is_weighted = 0'),
      fillBrand: r.prepare('UPDATE products SET brand = ? WHERE id = ? AND brand IS NULL'),
      saveState: r.prepare(
        `INSERT INTO registry_learn_state (chain_id, learned_through, products, aliases, updated_at) VALUES (@chainId, @through, @products, @aliases, @now)
         ON CONFLICT (chain_id) DO UPDATE SET learned_through = excluded.learned_through, products = products + excluded.products,
           aliases = aliases + excluded.aliases, updated_at = excluded.updated_at`,
      ),
    };
  }

  private canonical(id: string): string {
    let cur = id;
    for (let i = 0; i < MAX_REDIRECTS; i++) {
      const next = this.q.mergedInto.get(cur) as string | null | undefined;
      if (!next) return cur;
      cur = next;
    }
    return cur;
  }

  /** learns one chain's rows since its watermark */
  learnChain(chainId: string, now: Date): LearnReport {
    const since = (this.q.state.get(chainId) as string | undefined) ?? '';
    const rows = this.q.rows.all(chainId, since) as ChainItemRow[];
    const report: LearnReport = { chainId, rows: rows.length, products: 0, aliases: 0, learnedThrough: null };
    if (!rows.length) return report;
    const size = Math.max(1, this.opts.batch ?? 1000);
    for (let i = 0; i < rows.length; i += size) {
      const part = rows.slice(i, i + size);
      const last = i + size >= rows.length;
      this.raw.transaction(() => {
        const touched = new Set<string>();
        for (const row of part) this.learnRow(chainId, row, report, touched);
        refreshSearchText(this.raw, [...touched]);
        if (last) {
          report.learnedThrough = rows.at(-1)!.lastSeen;
          this.q.saveState.run({ chainId, through: report.learnedThrough, products: report.products, aliases: report.aliases, now: now.toISOString() });
        }
      })();
    }
    return report;
  }

  private learnRow(chainId: string, row: ChainItemRow, report: LearnReport, touched: Set<string>) {
    const { gtin, code } = aliasCodeOf(row.barcode, !!row.internalCode);
    let id = this.q.alias.get(chainId, code) as string | undefined;
    if (!id && gtin)
      id = (this.q.byGtin.get(gtin) as string | undefined) ?? (this.q.alias.get(PRICEIL, `b:${row.barcode}`) as string | undefined) ?? (this.q.alias.get(PRICEIL, `b:${gtin}`) as string | undefined);
    const weighted = row.isWeighted ? 1 : 0;
    const pack = weighted ? null : packSize(row.quantity, row.unitOfMeasure);
    if (id) id = this.canonical(id);
    else {
      id = newProductId();
      const unit = weighted ? 'kg' : (pack?.unit ?? 'unit');
      this.q.insertProduct.run({
        id,
        gtin,
        name: row.name,
        brand: row.manufacturer,
        category: FILES_CATEGORY,
        sizeValue: pack?.value ?? null,
        sizeUnit: pack?.unit ?? null,
        weighted,
        matchKey: matchKey({ category: FILES_CATEGORY, nameHe: row.name, unit }),
        searchText: '',
      });
      report.products++;
    }
    const isNewAlias = !this.q.alias.get(chainId, code);
    const changed = this.q.insertAlias.run(chainId, code, id, row.name).changes > 0;
    if (isNewAlias) report.aliases++;
    if (pack) this.q.fillSize.run(pack.value, pack.unit, id);
    if (row.manufacturer) this.q.fillBrand.run(row.manufacturer, id);
    if (changed) touched.add(id);
  }
}
