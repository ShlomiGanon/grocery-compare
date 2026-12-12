import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isIssue, summarize, toPriceRecord, weightedPricePer100g, type ItemLeaves, type PriceRecord } from './price-record';

/**
 * Fixtures are a handful of real <Item> elements from each chain's PriceFull of 2026-12-06 (the spike's sample branches), picked to
 * cover regular, weighted, internal-code and out-of-range items. Test-only reader for these flat files: production uses the
 * streaming XML reader, which yields the same lower-cased leaves.
 */
function fixtureItems(chain: string): ItemLeaves[] {
  const xml = readFileSync(new URL(`./fixtures/${chain}-pricefull.xml`, import.meta.url), 'utf8');
  return [...xml.matchAll(/<Item>([\s\S]*?)<\/Item>/g)].map(([, body]) => {
    const leaves: Record<string, string> = {};
    for (const m of body.matchAll(/<(\w+)\s*\/>|<(\w+)>([^<]*)<\/\2>/g)) leaves[(m[1] ?? m[2]).toLowerCase()] = m[3] ?? '';
    return leaves;
  });
}
const parsed = (chain: string) => fixtureItems(chain).map((l) => toPriceRecord(l));
const byCode = (chain: string, code: string) => parsed(chain).find((p) => !isIssue(p) && p.barcode === code) as PriceRecord;

describe('toPriceRecord on real chain files', () => {
  it.each(['shufersal', 'rami_levy', 'carrefour', 'victory'])('%s: parses every fixture item into a record or a reasoned issue', (chain) => {
    const items = parsed(chain);
    expect(items.length).toBeGreaterThanOrEqual(5);
    for (const p of items) {
      if (isIssue(p)) expect(['code', 'price', 'name']).toContain(p.issue);
      else {
        expect(p.barcode).toMatch(/^\d{4,14}$/);
        expect(p.price).toBeGreaterThan(0);
        expect(p.name.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps a regular item as published (Shufersal)', () => {
    const r = parsed('shufersal').find((p) => !isIssue(p) && !p.isWeighted && p.barcode.length === 13) as PriceRecord;
    expect(r.internalCode).toBe(false);
    expect(r.priceUpdatedAtLocal).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d/);
    expect(r.unitOfMeasure).not.toBeNull();
  });

  it('stores weighted items per 100 g from the per-kg ItemPrice', () => {
    // Victory 2002, "1 קילוגרם", ItemPrice 9.9 → ₪0.99 per 100 g
    expect(byCode('victory', '2002')).toMatchObject({ isWeighted: true, internalCode: true, price: 0.99 });
    // Victory labels this one "גרם 100" but ItemPrice 52 is per kg (UnitOfMeasurePrice says 5200)
    expect(byCode('victory', '1385104')).toMatchObject({ isWeighted: true, unitOfMeasure: 'גרם 100', price: 5.2 });
  });

  it('flags ItemType 0 as an internal code but keeps it valid', () => {
    expect(byCode('victory', '1193')).toMatchObject({ internalCode: true, price: 101.9, manufacturer: null, quantity: null });
  });

  it('rejects codes outside 4–14 digits and prices outside the F1 limits, with the reason', () => {
    const v = parsed('victory').filter(isIssue);
    expect(v).toContainEqual({ issue: 'code', barcode: '319' });
    expect(v).toContainEqual({ issue: 'price', barcode: '195951412115' }); // ₪5,750, not a grocery item
  });

  it('summarizes a file for the fitness check', () => {
    expect(summarize(parsed('victory'))).toEqual({
      items: 9,
      valid: 6,
      invalid: 3,
      internal: 3,
      weighted: 2,
      issues: { code: 2, price: 1, name: 0 },
    });
  });
});

describe('toPriceRecord edge cases', () => {
  const base = { itemcode: '7290000000001', itemprice: '10.00', bisweighted: '0', itemtype: '1', itemname: 'חלב' };

  it('reports a missing or non-numeric price as a price issue', () => {
    expect(toPriceRecord({ ...base, itemprice: '' })).toEqual({ issue: 'price', barcode: base.itemcode });
    expect(toPriceRecord({ ...base, itemprice: 'abc' })).toEqual({ issue: 'price', barcode: base.itemcode });
    expect(toPriceRecord({ ...base, itemprice: '0' })).toEqual({ issue: 'price', barcode: base.itemcode });
  });

  it('applies the ₪5,000 limit to the published price, also for weighted items', () => {
    expect(isIssue(toPriceRecord({ ...base, itemprice: '4999.99' }))).toBe(false);
    expect(toPriceRecord({ ...base, itemprice: '5000' })).toMatchObject({ issue: 'price' });
    expect(toPriceRecord({ ...base, bisweighted: '1', itemprice: '5000' })).toMatchObject({ issue: 'price' });
  });

  it('reports a missing code or name', () => {
    expect(toPriceRecord({ ...base, itemcode: undefined })).toEqual({ issue: 'code', barcode: null });
    expect(toPriceRecord({ ...base, itemcode: '72900000000011' + '1' })).toMatchObject({ issue: 'code' });
    expect(toPriceRecord({ ...base, itemname: '  ' })).toEqual({ issue: 'name', barcode: base.itemcode });
  });

  it('runs the adapter hook before validation', () => {
    const r = toPriceRecord({ ...base, itemcode: '00729' }, { normalizeItem: (x) => ({ ...x, barcode: x.barcode.replace(/^0+/, '') }) });
    expect(r).toMatchObject({ issue: 'code', barcode: '00729' });
    const ok = toPriceRecord({ ...base, itemcode: '0007290000000001' }, { normalizeItem: (x) => ({ ...x, barcode: x.barcode.replace(/^0+/, '') }) });
    expect(ok).toMatchObject({ barcode: '7290000000001', price: 10 });
  });

  it('rounds the per-100 g price to 4 decimals', () => {
    expect(weightedPricePer100g(10.9)).toBe(1.09);
    expect(weightedPricePer100g(33.33)).toBe(3.333);
  });
});
