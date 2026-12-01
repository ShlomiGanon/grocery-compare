import { describe, expect, it } from 'vitest';
import { backfillSizes } from '../../catalog/size-backfill';
import { sizeFromFields } from '../normalize/size-fields';
import { envelope } from './fake-priceil';
import { appFor, setup } from './priceil-test-helpers';

describe('pack size from PriceIL fields (primary), the name only as a fallback', () => {
  it('quantity + unitQty: millilitres, grams, kilograms, litres, units', () => {
    expect(sizeFromFields({ itemName: "חלב תנובה 3% מהדרין 2 ל' בכד", quantity: '2000.000', unitQty: 'מ"ל', unitOfMeasure: '100 מ"ל  ' })).toEqual({ value: 2, unit: 'l' });
    expect(sizeFromFields({ itemName: 'יופלה 3 אחוז מוקה', quantity: '150.000', unitQty: 'גרמים', unitOfMeasure: '100 גרם' })).toEqual({ value: 0.15, unit: 'kg' });
    expect(sizeFromFields({ itemName: 'פתיתי ביצים', quantity: '400.000', unitQty: 'גרם', unitOfMeasure: '100 גרם' })).toEqual({ value: 0.4, unit: 'kg' });
    expect(sizeFromFields({ itemName: 'סוכר', quantity: '1.000', unitQty: 'קילוגרם', unitOfMeasure: 'קילוגרם' })).toEqual({ value: 1, unit: 'kg' });
    expect(sizeFromFields({ itemName: 'חלב', quantity: '1', unitQty: 'ליטר', unitOfMeasure: '1ליטר' })).toEqual({ value: 1, unit: 'l' });
    expect(sizeFromFields({ itemName: '12 ביצים L פיקוח הר מירון', quantity: '12.000', unitQty: 'יחידה', unitOfMeasure: '1 יחידה' })).toEqual({ value: 12, unit: 'unit' });
  });

  it('the fields win over the name when both are present', () => {
    expect(sizeFromFields({ itemName: 'לחם 500 גרם', quantity: '750.000', unitQty: 'גרם' })).toEqual({ value: 0.75, unit: 'kg' });
  });

  it('unitOfMeasure names the unit when unitQty is empty', () => {
    expect(sizeFromFields({ itemName: 'מיץ', quantity: '1.500', unitQty: null, unitOfMeasure: 'ליטר' })).toEqual({ value: 1.5, unit: 'l' });
  });

  it('"1 unit" is one package: the real count comes from the name or qtyInPackage', () => {
    expect(sizeFromFields({ itemName: 'ביצים ארוזות M 30 יחידות', quantity: '1.000', unitQty: 'יחידות', unitOfMeasure: 'יחידות', qtyInPackage: 0 })).toEqual({ value: 30, unit: 'unit' });
    expect(sizeFromFields({ itemName: 'ביצים', quantity: '1.000', unitQty: 'יחידות', unitOfMeasure: 'יחידות', qtyInPackage: 18 })).toEqual({ value: 18, unit: 'unit' });
    expect(sizeFromFields({ itemName: 'בקבוק', quantity: '1.000', unitQty: 'יחידה', unitOfMeasure: '1 יחידה' })).toEqual({ value: 1, unit: 'unit' });
  });

  it('empty or junk fields fall back to parsing the name; no size anywhere gives null', () => {
    expect(sizeFromFields({ itemName: 'לחם אחיד 750 גרם', quantity: null, unitQty: null, unitOfMeasure: null })).toEqual({ value: 0.75, unit: 'kg' });
    expect(sizeFromFields({ itemName: 'קרם 350 מ"ל', quantity: '1.000', unitQty: '00000', unitOfMeasure: '0000000000' })).toEqual({ value: 0.35, unit: 'l' });
    expect(sizeFromFields({ itemName: 'חלב', quantity: '0.000', unitQty: null, unitOfMeasure: null })).toBeNull();
    expect(sizeFromFields({ itemName: 'לחם אחיד פרוס אגמי', quantity: '750.000', unitQty: null, unitOfMeasure: null })).toBeNull(); // a bare quantity is not guessed
  });

  it('weighted items have no pack size (priced per 100 g)', () => {
    expect(sizeFromFields({ itemName: 'עגבניות', quantity: '1.000', unitQty: 'ק"ג', isWeighted: true })).toBeNull();
  });

  it('works on the recorded real products: every field-derived size is plausible and agrees with the name when the name has one', async () => {
    const { fixture } = await import('./fake-priceil');
    const { parseSize } = await import('../normalize/size');
    let fromFields = 0;
    for (const f of ['groups_milk.json', 'groups_eggs.json', 'groups_bread.json']) {
      const d = fixture(f).data;
      for (const g of [d.bestMatch, ...d.allOthers].filter(Boolean))
        for (const p of g.products) {
          const s = sizeFromFields(p);
          if (!s) continue;
          expect(s.value).toBeGreaterThan(0);
          const named = parseSize(p.itemName);
          if (p.unitQty && named && named.unit === s.unit && s.unit !== 'unit') {
            fromFields++;
            expect(Math.abs(s.value - named.value) / named.value).toBeLessThan(0.05); // the API's fields and the name agree
          }
        }
    }
    expect(fromFields).toBeGreaterThan(0);
  });
});

describe('size from fields flows into products and is backfilled for saved ones', () => {
  const group = { id: 777, name: 'לחם אחיד', products: [{ itemCode: '7290000777001', itemName: 'לחם אחיד', quantity: '750.000', unitQty: 'גרם', unitOfMeasure: '100 גרם', isWeighted: false }] };
  const detailsOf = (code: string) => ({ itemCode: code, itemName: 'לחם אחיד', quantity: '750.000', unitQty: 'גרם', unitOfMeasure: '100 גרם', isWeighted: false });
  const handlers = [
    (c: { path: string }) => (c.path === '/products/groups' ? { json: envelope({ bestMatch: null, allOthers: [group], total: 1, page: 1, limit: 40 }) } : undefined),
    (c: { path: string }) => (c.path.startsWith('/products/7290000777') ? { json: envelope(detailsOf(c.path.split('/').pop()!)) } : undefined),
  ];

  it('a group name without a size gets one from the product fields at search time', async () => {
    const s = setup({ handlers });
    const app = await appFor(s);
    const p = (await app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('לחם') })).json().items[0];
    expect(p.size).toEqual({ value: 0.75, unit: 'kg' }); // the name says nothing; the fields do
    await app.close();
  });

  it('backfill gives every saved product without a size its size from GET /products/:barcode (not only when it reappears in a search)', async () => {
    const s = setup({ handlers });
    const app = await appFor(s);
    const p = (await app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('לחם') })).json().items[0];
    await s.h.db.updateTable('products').set({ size_value: null, size_unit: null }).execute(); // saved before sizes were read from fields
    expect((await s.registry.getProducts([p.id]))[0].size).toBeNull();
    const before = s.fake.count('GET', '/products/7290000777');
    const r = await backfillSizes(s.registry, s.provider);
    expect(r).toEqual({ checked: 1, updated: 1, failed: 0 });
    expect(s.fake.count('GET', '/products/7290000777')).toBe(before + 1);
    expect((await s.registry.getProducts([p.id]))[0].size).toEqual({ value: 0.75, unit: 'kg' });
    expect(await backfillSizes(s.registry, s.provider)).toEqual({ checked: 0, updated: 0, failed: 0 }); // nothing left to do
    await app.close();
  });

  it('a lookup that fails is counted and does not stop the run', async () => {
    const s = setup({ handlers: [handlers[0], (c: { path: string }) => (c.path.startsWith('/products/7290000777') ? { status: 400, json: { success: false, statusCode: 400, message: 'bad', timestamp: 'x' } } : undefined)] });
    const app = await appFor(s);
    await app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('לחם') });
    await s.h.db.updateTable('products').set({ size_value: null, size_unit: null }).execute();
    expect(await backfillSizes(s.registry, s.provider)).toEqual({ checked: 1, updated: 0, failed: 1 });
    await app.close();
  });
});
