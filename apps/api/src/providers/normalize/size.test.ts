import { describe, expect, it } from 'vitest';
import { compareSizes, parseSize } from './size';

describe('parseSize', () => {
  it('reads sizes from Hebrew product names (grams, kg, ml, litres, units)', () => {
    expect(parseSize('לחם אחיד 750 גרם')).toEqual({ value: 0.75, unit: 'kg' });
    expect(parseSize('קפה נמס 200 גרם עלית')).toEqual({ value: 0.2, unit: 'kg' });
    expect(parseSize("יופלה מוקה 150 גר'")).toEqual({ value: 0.15, unit: 'kg' });
    expect(parseSize('אורז בסמטי 1 ק"ג')).toEqual({ value: 1, unit: 'kg' });
    expect(parseSize('אורז בסמטי 5 ק״ג')).toEqual({ value: 5, unit: 'kg' });
    expect(parseSize('חלב תנובה 3% שומן 1 ליטר')).toEqual({ value: 1, unit: 'l' });
    expect(parseSize('חלב תנובה טרי 3% 2 ל')).toEqual({ value: 2, unit: 'l' });
    expect(parseSize("חלב 1.5 ל'")).toEqual({ value: 1.5, unit: 'l' });
    expect(parseSize('מיץ 500 מ"ל')).toEqual({ value: 0.5, unit: 'l' });
    expect(parseSize('ביצים 12 יח')).toEqual({ value: 12, unit: 'unit' });
    expect(parseSize('cola 330ml')).toEqual({ value: 0.33, unit: 'l' });
  });
  it('multipacks multiply: 6*35 גרם = 210 g', () => {
    expect(parseSize('כיכרות לחם 6*35 גרם')).toEqual({ value: 0.21, unit: 'kg' });
    expect(parseSize('שתייה 6X330 מל')).toEqual({ value: 1.98, unit: 'l' });
  });
  it('a percentage or a bare number is not a size; unit letters inside words are ignored', () => {
    expect(parseSize('חלב תנובה 3%')).toBeNull();
    expect(parseSize('12 ביצים L')).toBeNull();
    expect(parseSize('לחם אחיד פרוס')).toBeNull();
    expect(parseSize('גבינה 5 גבינות')).toBeNull();
    expect(parseSize('')).toBeNull();
    expect(parseSize(null)).toBeNull();
    expect(parseSize('0 גרם')).toBeNull();
  });
});

describe('compareSizes', () => {
  const g = (v: number) => ({ value: v, unit: 'kg' as const });
  it('same within 2%, different otherwise with the price factor requested / matched', () => {
    expect(compareSizes(g(0.75), g(0.75))).toEqual({ status: 'same', factor: 1 });
    expect(compareSizes(g(0.75), g(0.76))).toEqual({ status: 'same', factor: 1 });
    const d = compareSizes(g(0.5), g(0.75));
    expect(d.status).toBe('different');
    expect(d.factor).toBeCloseTo(0.6667, 3); // 500 g costs 2/3 of the 750 g pack at the same unit price
    expect(compareSizes(g(1), g(0.5)).factor).toBe(2);
  });
  it('unknown when one side has no size; incomparable across dimensions', () => {
    expect(compareSizes(null, g(1))).toEqual({ status: 'unknown', factor: 1 });
    expect(compareSizes(g(1), null)).toEqual({ status: 'unknown', factor: 1 });
    expect(compareSizes(g(1), { value: 1, unit: 'l' })).toEqual({ status: 'incomparable', factor: 1 });
    expect(compareSizes({ value: 12, unit: 'unit' }, g(1)).status).toBe('incomparable');
  });
});

describe('single Latin letters', () => {
  it('"12 L" is an egg size, not 12 litres; "1l" and "500g" glued to the number are units', () => {
    expect(parseSize('ביצים 12 L')).toBeNull();
    expect(parseSize('12 ביצים L')).toBeNull();
    expect(parseSize('ביצים XL 12 יח')).toEqual({ value: 12, unit: 'unit' });
    expect(parseSize('cola 1l')).toEqual({ value: 1, unit: 'l' });
    expect(parseSize('rice 500g')).toEqual({ value: 0.5, unit: 'kg' });
    expect(parseSize('rice 500 g')).toBeNull();
  });
});
