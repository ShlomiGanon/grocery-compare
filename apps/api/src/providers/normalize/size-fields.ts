import { parseSize, type Size, type SizeUnit } from './size';

/** The pack-size related fields of a PriceIL product (strings / numbers / null, very often empty). */
export interface SizeFields {
  itemName?: string | null;
  quantity?: string | number | null;
  unitQty?: string | null;
  unitOfMeasure?: string | null;
  qtyInPackage?: number | string | null;
  isWeighted?: boolean | null;
}

const LABELS: Array<[string, SizeUnit, number]> = [
  ['קילוגרם', 'kg', 1], ['קילו', 'kg', 1], ['קג', 'kg', 1], ['kg', 'kg', 1],
  ['גרמים', 'kg', 0.001], ['גרם', 'kg', 0.001], ['גרמ', 'kg', 0.001], ['גר', 'kg', 0.001], ['gr', 'kg', 0.001], ['g', 'kg', 0.001],
  ['מיליליטרים', 'l', 0.001], ['מיליליטר', 'l', 0.001], ['מל', 'l', 0.001], ['ml', 'l', 0.001],
  ['ליטרים', 'l', 1], ['ליטר', 'l', 1], ['l', 'l', 1],
  ['יחידות', 'unit', 1], ['יחידה', 'unit', 1], ['יחי', 'unit', 1], ['יח', 'unit', 1],
];

/** "גרמים", "מ"ל", "100 גרם", "1ליטר" -> the unit it names (digits, spaces and quotes ignored); null for junk such as "00000" */
function unitOfLabel(label: string | null | undefined): [SizeUnit, number] | null {
  const s = (label ?? '').toLowerCase().replace(/["'״׳` ]/g, '').replace(/^[\d.,]+/, '');
  const hit = LABELS.find(([t]) => t === s);
  return hit ? [hit[1], hit[2]] : null;
}
const num = (v: string | number | null | undefined) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};
const round = (s: Size): Size => ({ value: Math.round(s.value * 1e6) / 1e6, unit: s.unit });

/**
 * Pack size from PriceIL's own fields (primary source), falling back to parsing the name only when they are empty:
 *   quantity + unitQty         ("2000.000" + "מ"ל" = 2 l, "150" + "גרמים" = 0.15 kg, "12" + "יחידה" = 12 units)
 *   quantity + unitOfMeasure   (when unitQty is empty: "1.5" + "ליטר")
 *   qtyInPackage               (a single "package" of N units)
 *   the name                   ("750 גרם")
 * Weighted items are priced per 100 g and have no pack size. A bare quantity without any unit label is not guessed.
 */
export function sizeFromFields(p: SizeFields): Size | null {
  if (p.isWeighted) return null;
  const q = num(p.quantity);
  const label = unitOfLabel(p.unitQty) ?? unitOfLabel(p.unitOfMeasure);
  if (q !== null && label) {
    const [unit, factor] = label;
    if (unit === 'unit' && q <= 1) {
      // "1 unit" usually means "one package": the real count is in the name or in qtyInPackage
      const named = parseSize(p.itemName);
      if (named?.unit === 'unit') return named;
      const pack = num(p.qtyInPackage);
      if (pack !== null && pack > 1) return { value: pack, unit: 'unit' };
    }
    return round({ value: q * factor, unit });
  }
  return parseSize(p.itemName);
}
