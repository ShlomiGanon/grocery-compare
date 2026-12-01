import type { Unit } from '@grocery/shared';

/**
 * Name/barcode normalisation used to MATCH chain items into the product registry (catalog/registry.ts).
 * Nothing here mints ids: ids are opaque and stable and live in the registry. `matchKey` is only a
 * lookup key for items without a barcode (weighted produce, bakery, deli).
 */

const NIQQUD = /[֑-ׇ]/g;
const NOISE_WORDS = new Set([
  'טרי', 'טריה', 'טרייה', 'טריים', 'טריות', 'ארוז', 'ארוזה', 'ארוזים', 'במשקל', 'לק"ג', 'לקג', 'קג', 'ק"ג', 'יחידה', 'יח',
  'מובחר', 'מובחרת', 'אורגני', 'ישראלי', 'ישראלית', 'כ', 'של', 'גרם', 'גר',
]);

/** curated synonyms/plurals → canonical singular token */
const SYNONYMS: Record<string, string> = {
  עגבניות: 'עגבניה', עגבנייה: 'עגבניה', עגבניה: 'עגבניה', שרי: 'שרי',
  מלפפונים: 'מלפפון', מלפפון: 'מלפפון',
  בננות: 'בננה', בננה: 'בננה',
  תפוחים: 'תפוח', תפוח: 'תפוח',
  תפוזים: 'תפוז', תפוז: 'תפוז',
  בצלים: 'בצל', בצל: 'בצל',
  גזרים: 'גזר', גזר: 'גזר',
  לימונים: 'לימון', לימון: 'לימון',
  פלפלים: 'פלפל', פלפל: 'פלפל',
  'תפוחי-אדמה': 'תפוח-אדמה', 'תפוחי אדמה': 'תפוח-אדמה', 'תפוח אדמה': 'תפוח-אדמה',
};

export function normalizeHebrewName(raw: string): string {
  let s = raw.replace(NIQQUD, '').replace(/["'״׳`]/g, '').replace(/[(),.;:!?/\\]/g, ' ').toLowerCase();
  s = s.replace(/\s+/g, ' ').trim();
  // multi-word synonyms first
  for (const k of Object.keys(SYNONYMS).filter((k) => k.includes(' '))) s = s.replace(k, SYNONYMS[k]);
  const toks = s
    .split(' ')
    .filter((t) => t && !NOISE_WORDS.has(t) && !/^\d+$/.test(t))
    .map((t) => SYNONYMS[t] ?? t);
  return [...new Set(toks)].sort().join('-');
}

export function normalizeGtin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  return digits.length >= 8 && digits.length <= 14 ? digits : null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Match key for barcode-less items: <category>:<normalised-name>:<unit> */
export function matchKey(p: { nameHe: string; category: string; unit: Unit }): string {
  return `${slug(p.category)}:${normalizeHebrewName(p.nameHe)}:${p.unit}`;
}

/**
 * Unit normalisation. Everything is expressed as kg / l / unit; size values are converted
 * (g→kg, ml→l). Prices from sources are VAT-inclusive (Israeli shelf prices); if a source
 * returns pre-VAT prices call `addVat`.
 */
export function normalizeUnit(value: number, rawUnit: string): { value: number; unit: Unit } {
  const u = rawUnit.trim().toLowerCase().replace(/[.'"״]/g, '');
  switch (u) {
    case 'g': case 'gr': case 'גרם': case 'גר': return { value: value / 1000, unit: 'kg' };
    case 'kg': case 'קג': case 'קילו': case 'קילוגרם': return { value, unit: 'kg' };
    case 'ml': case 'מל': case 'מיליליטר': return { value: value / 1000, unit: 'l' };
    case 'l': case 'lt': case 'ליטר': case 'ל': return { value, unit: 'l' };
    default: return { value, unit: 'unit' };
  }
}

export const VAT_RATE = 0.18; // Israel, 2025+
export const addVat = (priceExVat: number, rate = VAT_RATE) => Math.round(priceExVat * (1 + rate) * 100) / 100;
