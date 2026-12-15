import { describe, expect, it } from 'vitest';
import { normalizeProductName } from './normalize-name';
import { cleanSearch } from './registry';

describe('normalizeProductName (Layer 2, section 2)', () => {
  it.each([
    // digits apart from letters
    ['חלב 3% 1ליטר', 'חלב 3 % 1 ליטר'],
    ['קמח 500גרם', 'קמח 500 גרם'],
    ['גבינה5%', 'גבינה 5 %'],
    // unit spellings
    ["סוכר 1 ק\"ג", 'סוכר 1 קג'],
    ['סוכר 1 קג', 'סוכר 1 קג'],
    ['אורז 1 קילו', 'אורז 1 קג'],
    ["שוקולד 100 גר'", 'שוקולד 100 גרם'],
    ['שוקולד 100 גר', 'שוקולד 100 גרם'],
    ["שוקולד 100 ג'", 'שוקולד 100 גרם'],
    ['שמנת 250 מ"ל', 'שמנת 250 מל'],
    ['שמנת 250 מל', 'שמנת 250 מל'],
    ["מים 1.5 ל'", 'מים 1.5 ליטר'],
    ['מים 1.5 ליט', 'מים 1.5 ליטר'],
    ["ביצים 12 יח'", 'ביצים 12 יחידות'],
    ['מארז של 6 יוגורט', 'מארז 6 יוגורט'],
    // pack counts
    ['מים 6*1.5 ליטר', 'מים 6 x 1.5 ליטר'],
    ['מים 6X1.5', 'מים 6 x 1.5'],
    ['מים 6 × 1.5', 'מים 6 x 1.5'],
    // punctuation and spaces
    ['במבה-אסם  80 גרם', 'במבה אסם 80 גרם'],
    ['קפה נמס/עלית, 200 גרם.', 'קפה נמס עלית 200 גרם'],
    ['שמן 2,5 ליטר', 'שמן 2,5 ליטר'],
    // brand prefixes and words that only look like units stay
    ['תנובה חלב', 'תנובה חלב'],
    ['ג בינה', 'ג בינה'],
    ['ל חם', 'ל חם'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeProductName(input)).toBe(expected);
  });

  it('is idempotent', () => {
    for (const s of ['חלב 3% 1ליטר', "מים 6X1.5 ל'", 'מארז של של 6', 'גבינת קוטג\' 5% 250גר\'', '  ', 'abc-12x4/5.']) {
      const once = normalizeProductName(s);
      expect(normalizeProductName(once)).toBe(once);
    }
  });

  it('a chain spelling and a user query meet after cleanSearch', () => {
    const index = cleanSearch(normalizeProductName("גבינת קוטג' 5% 250גר'"));
    const query = cleanSearch(normalizeProductName("קוטג' 5%"));
    for (const t of query.split(' ')) expect(index.split(' ')).toContain(t);
  });
});
