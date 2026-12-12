/**
 * Product-name normalization for search (docs/PHASE11_LAYER2_DESIGN.md, section 2). Applied before `cleanSearch` both when a
 * product's `search_text` is built and to every query, so the chains' noisy spellings ("1ליטר", "500גר'", "6X1.5", "ק"ג") and the
 * user's meet in one form. No stemming and no transliteration. Idempotent: normalizing twice gives the same text.
 */

/** unit spellings → one token; keys are the token with its quotes removed, `quoted` only when the original carried a quote mark */
const UNITS: Record<string, string> = { גר: 'גרם', גרם: 'גרם', מל: 'מל', קג: 'קג', קילו: 'קג', ליט: 'ליטר', ליטר: 'ליטר' };
const QUOTED_ONLY: Record<string, string> = { ג: 'גרם', ל: 'ליטר', יח: 'יחידות' };
const QUOTES = /["'״׳`]/g;

export function normalizeProductName(name: string): string {
  let s = name.normalize('NFC');
  // pack counts: 6*1.5, 6X1.5, 6 × 1.5 → 6 x 1.5
  s = s.replace(/(\d)\s*[*xX×]\s*(?=\d)/g, '$1 x ');
  // digits apart from letters and from the percent sign: 1ליטר → 1 ליטר, גבינה5% → גבינה 5 %
  s = s.replace(/(\d)(?=\p{L})/gu, '$1 ').replace(/(\p{L})(?=\d)/gu, '$1 ');
  s = s.replace(/(\d)\s*%/g, '$1 %').replace(/%(?=\S)/g, '% ');
  // punctuation between words: - / , . (a decimal point or comma between digits stays)
  s = s.replace(/[-/–—]/g, ' ').replace(/(?<!\d)[.,]|[.,](?!\d)/g, ' ');
  const out: string[] = [];
  for (const raw of s.split(/\s+/).filter(Boolean)) {
    const bare = raw.replace(QUOTES, '');
    const quoted = bare !== raw;
    const unit = UNITS[bare] ?? (quoted ? QUOTED_ONLY[bare] : undefined);
    if (unit) out.push(unit);
    else if (bare === 'של' && out.at(-1) === 'מארז') continue; // "מארז של 6" → "מארז 6"
    else out.push(raw);
  }
  return out.join(' ');
}
