import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bootstrapData } from '../bootstrap';
import { HEBREW, hashText } from '../logging';
import { MockPriceProvider } from '../providers/mock/mock-provider';
import { openDatabase } from '../db/database';
import { createTestContext } from './context';

const capture = () => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(...String(chunk).split('\n').filter(Boolean));
      cb();
    },
  });
  return { lines, stream };
};

describe('console/log output policy: English only, no Hebrew data', () => {
  it('no log line contains Hebrew (U+0590-U+05FF) across search, compare, errors and failures', { timeout: 60_000 }, async () => {
    const { lines, stream } = capture();
    const ctx = await createTestContext({ logStream: stream, env: { LOG_LEVEL: 'debug' }, failChains: ['rami_levy'] });
    const query = 'חלב טרי 3%';
    const search = await ctx.app.inject({ url: `/v1/products/search?q=${encodeURIComponent(query)}` });
    expect(search.statusCode).toBe(200);
    expect(search.json().items.length).toBeGreaterThan(0); // Hebrew data is still returned to clients
    const items = (await ctx.registry.search('חלב', 3)).map((p) => ({ productId: p.id, qty: 2 }));
    const cmp = await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items, location: { lat: 32.0809, lng: 34.7806 }, radiusKm: 30 } });
    expect(cmp.statusCode).toBe(200);
    expect(JSON.stringify(cmp.json())).toMatch(HEBREW); // the Hebrew explanation field is untouched
    await ctx.app.inject({ url: '/v1/geocode?q=' + encodeURIComponent('רחוב הרצל 1 תל אביב') }); // geocoder failure path
    await ctx.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload: { items: [{ productId: 'בדיקה', qty: 'x' }] } }); // 400 with Hebrew input
    await ctx.app.inject({ url: '/v1/products/search?q=' + encodeURIComponent('שלום') + '&limit=-5' });
    await ctx.app.inject({ url: '/v1/does/not/exist/' + encodeURIComponent('עברית') });
    await ctx.close();

    expect(lines.length).toBeGreaterThan(5);
    expect(lines.filter((l) => HEBREW.test(l))).toEqual([]);

    const records = lines.map((l) => JSON.parse(l));
    const s = records.find((o) => o.path === '/v1/products/search' && o.status === 200)!;
    expect(s.msg).toMatch(/^GET \/v1\/products\/search 200 \d+ms$/);
    expect(s.qLen).toBe([...query].length);
    expect(s.qHash).toBe(hashText(query));
    expect(JSON.stringify(s)).not.toContain('q='); // no query string in the log
    expect(records.some((o) => /chain failed during comparison/.test(o.msg) && o.chainId === 'rami_levy')).toBe(true);
  });

  it('bootstrap/migration output is English with no product names', async () => {
    const out: string[] = [];
    const h = openDatabase(':memory:');
    await bootstrapData(h, new MockPriceProvider(), (m) => out.push(m));
    await h.close();
    expect(out).toHaveLength(3);
    expect(out.join('\n')).not.toMatch(HEBREW);
    expect(out[0]).toContain('migrations applied');
  });

  it('source scan: no Hebrew literal appears on a console.* or logger call in server code', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const files = walk('src').filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.includes('mock'));
    const bad = files.flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').map((l, i) => ({ f, i: i + 1, l })).filter(({ l }) => /(console\.\w+|log\??\.\w+)\(/.test(l) && HEBREW.test(l)),
    );
    expect(bad).toEqual([]);
  });
});
