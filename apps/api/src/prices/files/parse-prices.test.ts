import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parsePrices } from './parse-prices';
import { isIssue, summarize, type ParsedItem, type PriceRecord } from './price-record';

const fixture = (chain: string) => readFileSync(new URL(`./fixtures/${chain}-pricefull.xml`, import.meta.url));
async function all(it: AsyncIterable<ParsedItem>) {
  const out: ParsedItem[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe('parsePrices (the shared streaming parser)', () => {
  it.each(['shufersal', 'rami_levy', 'carrefour', 'victory'])('%s: reads a gzip file the way the chains publish it', async (chain) => {
    const plain = await all(parsePrices(new Uint8Array(fixture(chain))));
    const gz = await all(parsePrices(new Uint8Array(gzipSync(fixture(chain)))));
    expect(gz).toEqual(plain);
    expect(plain.length).toBeGreaterThanOrEqual(5);
  });

  it('gives the same records as the item parser, issues included (Victory: 6 valid, 3 with a reason)', async () => {
    expect(summarize(await all(parsePrices(new Uint8Array(gzipSync(fixture('victory'))))))).toEqual({ items: 9, valid: 6, invalid: 3, internal: 3, weighted: 2, issues: { code: 2, price: 1, name: 0 } });
  });

  it("applies the adapter's normalizeItem before validation", async () => {
    const pad = (r: PriceRecord): PriceRecord => ({ ...r, barcode: r.barcode.padStart(4, '0') });
    const items = await all(parsePrices(new Uint8Array(fixture('victory')), { normalizeItem: pad }));
    expect(items.filter(isIssue).filter((i) => i.issue === 'code')).toEqual([]); // the 3-digit codes are padded to 4
  });

  it('reads a UTF-16 file with a BOM (as some portals serve them)', async () => {
    const xml = '<Root><Items><Item><ItemCode>7290000000001</ItemCode><ItemType>1</ItemType><ItemName>חלב</ItemName><ItemPrice>6.90</ItemPrice><bIsWeighted>0</bIsWeighted></Item></Items></Root>';
    const bytes = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Buffer.from(xml, 'utf16le'))]);
    expect(await all(parsePrices(bytes))).toEqual([expect.objectContaining({ barcode: '7290000000001', name: 'חלב', price: 6.9 })]);
  });
});
