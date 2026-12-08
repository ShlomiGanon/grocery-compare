import { randomBytes } from 'node:crypto';
import type { Product, Unit } from '@grocery/shared';
import { matchKey, normalizeGtin } from '../providers/normalize/canonical';
import { buildSearchText } from './search-text';

/**
 * Product registry = the single source of truth for product identity.
 *
 * Product ids are OPAQUE and STABLE ("prd_<random>"): minted once, never derived from a name, so a
 * chain renaming an item can never change an id referenced by a saved basket. Everything a chain
 * sends is MATCHED INTO the registry (never turned into an id on the fly):
 *
 *   1. alias   (chainId, chainItemCode) already known        → that product   (rename-proof)
 *   2. GTIN    barcode equals a known product's GTIN         → that product, alias recorded
 *   3. matchKey (items WITHOUT barcode: weighted produce, bakery…) normalised-name key        → that product, alias recorded
 *   4. otherwise a new product is created (stable id) + alias
 *
 * Duplicates (e.g. a chain re-codes an item and renames it so nothing matches) are fixed by
 * `merge(from, into)`: `from` keeps existing as a redirect, so old saved baskets still resolve.
 */

/** An item exactly as a chain delivers it. */
export interface SourceItem {
  chainId: string;
  itemCode: string;
  gtin?: string | null;
  nameHe: string;
  brand?: string | null;
  category: string;
  size?: { value: number; unit: Unit } | null;
  isWeighted: boolean;
  /**
   * The source already provides stable identity (PriceIL product groups): skip barcode / name-key matching,
   * only the (chain, item code) alias identifies the product. A new alias creates a new product.
   */
  strictIdentity?: boolean;
  /** further item codes of the same product (e.g. every barcode of a PriceIL group); recorded as aliases */
  extraCodes?: string[];
}

export type MatchedBy = 'alias' | 'gtin' | 'match_key' | 'created';

export interface SearchOptions {
  /**
   * Layer 2 search ranking (docs/PHASE11_LAYER2_DESIGN.md, section 2): how many stores of the user's area carry a product, from a warm
   * area snapshot. Products carried in the area come first, most carried first; ties keep today's order. Absent = today's order.
   */
  carriedIn?: (productId: string) => number;
}

export interface ProductRegistry {
  resolve(item: SourceItem): Promise<{ productId: string; matchedBy: MatchedBy }>;
  syncCatalog(items: SourceItem[]): Promise<{ created: number; matched: number }>;
  /** Canonical products for the ids (redirects followed, de-duplicated). Unknown ids are omitted. */
  getProducts(ids: string[]): Promise<Product[]>;
  /** requested id → canonical id (identity when not merged). Unknown ids are omitted. */
  canonicalize(ids: string[]): Promise<Map<string, string>>;
  /** `chainIds`: only products that at least one of these chains carries (an alias exists), so the UI never offers an item the
   *  active source cannot price (e.g. products left in the shared database by another provider) */
  search(q: string, limit: number, chainIds?: readonly string[], opts?: SearchOptions): Promise<Product[]>;
  byCategory(category: string, limit: number): Promise<Product[]>;
  /** product id → the chain's item codes for it */
  codesFor(chainId: string, productIds: string[]): Promise<Map<string, string[]>>;
  /** chain item code → product id */
  productIdsFor(chainId: string, codes: string[]): Promise<Map<string, string>>;
  merge(fromId: string, intoId: string): Promise<void>;
  /** record an additional chain item code (e.g. another barcode of a PriceIL group) for an existing product */
  linkAlias(chainId: string, code: string, productId: string, chainName: string): Promise<void>;
}

export interface ProductRecord extends Product {
  matchKey: string | null;
  searchText: string;
  mergedInto: string | null;
}

export const newProductId = () => `prd_${randomBytes(8).toString('hex')}`;
const FINAL_LETTERS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
/**
 * Search normalisation applied BOTH when indexing (products.search_text) and when querying:
 * niqqud/cantillation stripped, final letters folded to their regular forms (ך→כ ם→מ ן→נ ף→פ ץ→צ,
 * so a missing/extra final form never prevents a match), quotes/gershayim removed, lower-cased.
 */
export function cleanSearch(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[֑-ׇ]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINAL_LETTERS[c])
    .replace(/["'״׳`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function unitOf(item: Pick<SourceItem, 'size' | 'isWeighted'>): Unit {
  return item.isWeighted ? 'kg' : (item.size?.unit ?? 'unit');
}

export abstract class BaseRegistry implements ProductRegistry {
  protected abstract findAlias(chainId: string, code: string): Promise<string | null>;
  protected abstract findByGtin(gtin: string): Promise<string | null>;
  protected abstract findByMatchKey(key: string): Promise<string | null>;
  protected abstract insertProduct(rec: ProductRecord): Promise<void>;
  /** fill in the pack size of an existing product that has none (sizes are parsed from names, which older rows lack) */
  protected abstract setSizeIfMissing(id: string, size: { value: number; unit: Unit }): Promise<void>;
  protected abstract upsertAlias(chainId: string, code: string, productId: string, chainName: string): Promise<void>;
  /** follow merged_into redirects */
  protected abstract redirect(id: string): Promise<string | null>;
  abstract getProducts(ids: string[]): Promise<Product[]>;
  abstract search(q: string, limit: number, chainIds?: readonly string[], opts?: SearchOptions): Promise<Product[]>;
  abstract byCategory(category: string, limit: number): Promise<Product[]>;
  abstract codesFor(chainId: string, productIds: string[]): Promise<Map<string, string[]>>;
  abstract productIdsFor(chainId: string, codes: string[]): Promise<Map<string, string>>;
  abstract merge(fromId: string, intoId: string): Promise<void>;

  async canonicalize(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const id of new Set(ids)) {
      const c = await this.redirect(id);
      if (c) out.set(id, c);
    }
    return out;
  }

  async resolve(item: SourceItem) {
    const aliasTarget = await this.findAlias(item.chainId, item.itemCode);
    if (aliasTarget) {
      const id = (await this.redirect(aliasTarget)) ?? aliasTarget;
      await this.upsertAlias(item.chainId, item.itemCode, id, item.nameHe); // refresh name (rename-proof)
      if (item.size) await this.setSizeIfMissing(id, item.size);
      for (const c of item.extraCodes ?? []) if (!(await this.findAlias(item.chainId, c))) await this.upsertAlias(item.chainId, c, id, item.nameHe); // never steal a code from another product
      return { productId: id, matchedBy: 'alias' as const };
    }
    const gtin = normalizeGtin(item.gtin);
    const key = gtin ? null : matchKey({ category: item.category, nameHe: item.nameHe, unit: unitOf(item) });
    let id = item.strictIdentity ? null : gtin ? await this.findByGtin(gtin) : await this.findByMatchKey(key!);
    let matchedBy: MatchedBy = gtin ? 'gtin' : 'match_key';
    if (!id) {
      id = newProductId();
      matchedBy = 'created';
      await this.insertProduct({
        id,
        gtin,
        nameHe: item.nameHe,
        brand: item.brand ?? null,
        category: item.category,
        size: item.size ?? null,
        isWeighted: item.isWeighted,
        matchKey: key ?? matchKey({ category: item.category, nameHe: item.nameHe, unit: unitOf(item) }),
        searchText: buildSearchText(item.nameHe, item.brand ?? null),
        mergedInto: null,
      });
    }
    await this.upsertAlias(item.chainId, item.itemCode, id, item.nameHe);
    for (const c of item.extraCodes ?? []) if (!(await this.findAlias(item.chainId, c))) await this.upsertAlias(item.chainId, c, id, item.nameHe); // never steal a code from another product
    return { productId: id, matchedBy };
  }

  async linkAlias(chainId: string, code: string, productId: string, chainName: string) {
    await this.upsertAlias(chainId, code, (await this.redirect(productId)) ?? productId, chainName);
  }

  async syncCatalog(items: SourceItem[]) {
    let created = 0;
    let matched = 0;
    for (const it of items) (await this.resolve(it)).matchedBy === 'created' ? created++ : matched++;
    return { created, matched };
  }
}
