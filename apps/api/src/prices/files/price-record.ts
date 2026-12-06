/**
 * Shared parsing of one <Item> of a chain's PriceFull / Price file into a normalized price record
 * (docs/PHASE11_LAYER1_DESIGN.md, sections 3 and 6). Every chain publishes the same schema; chain quirks go in the adapter's
 * optional normalizeItem hook, applied before validation.
 *
 * Input is the item's leaf elements with lower-cased names (`itemcode`, `itemprice`, `bisweighted`, …), the shape the streaming
 * XML reader produces. Nothing here reads files or touches a database.
 */

/** Leaf text of one <Item>, keyed by lower-cased element name. Empty elements may be '' or missing. */
export type ItemLeaves = Readonly<Record<string, string | undefined>>;

export interface PriceRecord {
  /** ItemCode as published (manufacturer barcode, or the chain's internal code when `internalCode`) */
  barcode: string;
  /** regular price in shekels: per unit, or per 100 g when `isWeighted` (the price_cache convention) */
  price: number;
  isWeighted: boolean;
  /** ItemType 0: the chain's own code, not a manufacturer barcode */
  internalCode: boolean;
  name: string;
  manufacturer: string | null;
  unitOfMeasure: string | null;
  quantity: number | null;
  /** PriceUpdateTime as published: Israel local time, no zone; converted to UTC by the writer */
  priceUpdatedAtLocal: string | null;
}

export type IssueReason = 'code' | 'price' | 'name';
export interface PriceIssue {
  issue: IssueReason;
  /** the offending ItemCode, when there is one */
  barcode: string | null;
}
export type ParsedItem = PriceRecord | PriceIssue;

export const isIssue = (x: ParsedItem): x is PriceIssue => 'issue' in x;

/** Validity limits behind fitness check F1 (approved 2026-12-06). */
export const ITEM_LIMITS = { codeDigits: { min: 4, max: 14 }, priceMin: 0, priceMaxExclusive: 5000 } as const;

const CODE_RE = new RegExp(`^\\d{${ITEM_LIMITS.codeDigits.min},${ITEM_LIMITS.codeDigits.max}}$`);

const text = (v: string | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};
const num = (v: string | undefined): number | null => {
  const t = text(v);
  if (t === null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * Weighted items: the published ItemPrice is per kilogram in all four chains, whatever UnitOfMeasure says (Victory labels some
 * weighted items "גרם 100" with ItemPrice 52 and UnitOfMeasurePrice 5200, which only reads as ₪52/kg). Stored per 100 g.
 */
export const weightedPricePer100g = (pricePerKg: number): number => round4(pricePerKg / 10);

export interface ParseOptions {
  /** the adapter's chain-specific fix-ups, applied to the record before validation */
  normalizeItem?: (r: PriceRecord) => PriceRecord;
}

export function toPriceRecord(leaves: ItemLeaves, opts: ParseOptions = {}): ParsedItem {
  const barcode = text(leaves.itemcode);
  const published = num(leaves.itemprice);
  const isWeighted = text(leaves.bisweighted) === '1';
  let rec: PriceRecord = {
    barcode: barcode ?? '',
    price: published === null ? Number.NaN : isWeighted ? weightedPricePer100g(published) : published,
    isWeighted,
    internalCode: text(leaves.itemtype) === '0',
    name: text(leaves.itemname) ?? '',
    manufacturer: text(leaves.manufacturename),
    unitOfMeasure: text(leaves.unitofmeasure),
    quantity: num(leaves.quantity),
    priceUpdatedAtLocal: text(leaves.priceupdatetime),
  };
  if (opts.normalizeItem) rec = opts.normalizeItem(rec);

  if (!CODE_RE.test(rec.barcode)) return { issue: 'code', barcode: barcode };
  // limits apply to the published price (per kg for weighted items), so ₪5,000 means the same on every line
  const shelf = rec.isWeighted ? rec.price * 10 : rec.price;
  if (!(shelf > ITEM_LIMITS.priceMin && shelf < ITEM_LIMITS.priceMaxExclusive)) return { issue: 'price', barcode: rec.barcode };
  if (!rec.name) return { issue: 'name', barcode: rec.barcode };
  return rec;
}

export interface ParseSummary {
  items: number;
  valid: number;
  invalid: number;
  internal: number;
  weighted: number;
  issues: Record<IssueReason, number>;
}

export function summarize(parsed: Iterable<ParsedItem>): ParseSummary {
  const s: ParseSummary = { items: 0, valid: 0, invalid: 0, internal: 0, weighted: 0, issues: { code: 0, price: 0, name: 0 } };
  for (const p of parsed) {
    s.items++;
    if (isIssue(p)) {
      s.invalid++;
      s.issues[p.issue]++;
    } else {
      s.valid++;
      if (p.internalCode) s.internal++;
      if (p.isWeighted) s.weighted++;
    }
  }
  return s;
}
