export type SizeUnit = 'kg' | 'l' | 'unit';
export interface Size {
  value: number;
  unit: SizeUnit;
}

const UNIT_TOKENS: Array<[string, SizeUnit, number]> = [
  // mass (stored in kg)
  ['קילוגרם', 'kg', 1], ['קילו', 'kg', 1], ['קג', 'kg', 1], ['kg', 'kg', 1],
  ['גרמים', 'kg', 0.001], ['גרם', 'kg', 0.001], ['גרמ', 'kg', 0.001], ['גר', 'kg', 0.001], ['gr', 'kg', 0.001], ['ג', 'kg', 0.001],
  // volume (stored in litres)
  ['מיליליטר', 'l', 0.001], ['מל', 'l', 0.001], ['ml', 'l', 0.001],
  ['ליטרים', 'l', 1], ['ליטר', 'l', 1], ['ltr', 'l', 1], ['ל', 'l', 1],
  // count
  ['יחידות', 'unit', 1], ['יחידה', 'unit', 1], ['יחי', 'unit', 1], ['יח', 'unit', 1],
];
const TOKEN = UNIT_TOKENS.map(([t]) => t).sort((a, b) => b.length - a.length).join('|');
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const MULTI = new RegExp(String.raw`${NUM}\s*[*x×]\s*${NUM}\s*(${TOKEN})(?![א-תa-z])`, 'i');
const SINGLE = new RegExp(String.raw`(?<![\d.,])${NUM}\s*(${TOKEN})(?![א-תa-z])`, 'i');
// "500g" / "1l": a single Latin letter counts as a unit only when it is attached to the number ("12 L" is an egg size)
const TIGHT = new RegExp(String.raw`(?<![\d.,])${NUM}(l|g)(?![\u05D0-\u05EAa-z])`, 'i');
const toNum = (s: string) => Number(s.replace(',', '.'));
const round = (s: Size): Size => ({ value: Math.round(s.value * 1e6) / 1e6, unit: s.unit });

/**
 * Pack size from a product name: "750 גרם", "1.5 ליטר", "6*35 גרם" (= 210 g), "2 ל'", "500 מ"ל", "12 יח'".
 * Mass is returned in kg, volume in litres, counts as units. null when the name carries no size.
 */
export function parseSize(name: string | null | undefined): Size | null {
  const s = (name ?? '').toLowerCase().replace(/["'״׳`’]/g, '');
  const factor = (tok: string) => UNIT_TOKENS.find(([t]) => t === tok.toLowerCase())!;
  const m = MULTI.exec(s);
  if (m) {
    const [, unit, f] = factor(m[3]);
    return round({ value: toNum(m[1]) * toNum(m[2]) * f, unit });
  }
  const tight = TIGHT.exec(s);
  const one = SINGLE.exec(s) ?? (tight ? [tight[0], tight[1], tight[2] === 'g' || tight[2] === 'G' ? 'gr' : 'ltr'] : null);
  if (one) {
    const [, unit, f] = factor(one[2]);
    const value = toNum(one[1]) * f;
    return value > 0 ? round({ value, unit }) : null;
  }
  return null;
}

export type SizeStatus = 'same' | 'different' | 'incomparable' | 'unknown';

/**
 * Compares the requested pack size with the size of the item a store actually matched.
 * `factor` = requested / matched: multiply the matched item's price by it to get the price of the requested amount at the
 * matched item's unit price (only meaningful when status is 'same' or 'different').
 */
export function compareSizes(requested: Size | null | undefined, matched: Size | null | undefined, tolerance = 0.02): { status: SizeStatus; factor: number } {
  if (!requested || !matched) return { status: 'unknown', factor: 1 };
  if (requested.unit !== matched.unit) return { status: 'incomparable', factor: 1 };
  const factor = requested.value / matched.value;
  return Math.abs(factor - 1) <= tolerance ? { status: 'same', factor: 1 } : { status: 'different', factor };
}
