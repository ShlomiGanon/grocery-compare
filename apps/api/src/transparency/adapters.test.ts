import { describe, expect, it } from 'vitest';
import { CAPABILITIES, CarrefourAdapter, createAdapter, israelTime, newest, parseFileName, publishedAfter, RamiLevyAdapter, ShufersalAdapter, VictoryAdapter, type ChainKey, type FetchLike } from './adapters';

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
/** a fake portal: url (prefix) → response */
function fakeFetch(routes: Record<string, (c: Call) => { status?: number; body: string | Uint8Array; cookies?: string[] }>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init = {}) => {
    const c = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body };
    calls.push(c);
    const route = Object.keys(routes).sort((a, b) => b.length - a.length).find((r) => url.startsWith(r));
    const r = route ? routes[route](c) : { status: 404, body: '' };
    const bytes = typeof r.body === 'string' ? new TextEncoder().encode(r.body) : r.body;
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      headers: { get: () => null, getSetCookie: () => r.cookies ?? [] },
      text: async () => new TextDecoder().decode(bytes),
      arrayBuffer: async () => bytes.slice().buffer,
    };
  };
  return { fetch, calls };
}

describe('file names and times', () => {
  it('parses every chain\'s naming, store numbers without leading zeros, Israel time to UTC (winter +2, summer +3)', () => {
    expect(parseFileName('PromoFull7290027600007-001-001-20261206-030000.gz')).toEqual({ kind: 'PromoFull', chainId: '7290027600007', fileStoreId: '1', publishedAt: new Date('2026-12-06T01:00:00Z') });
    expect(parseFileName('Stores7290058140886-000-20261206-050500.xml')).toMatchObject({ kind: 'Stores', fileStoreId: null, publishedAt: new Date('2026-12-06T03:05:00Z') });
    expect(parseFileName('Stores7290696200003-000-20261206060100-060100.gz')).toMatchObject({ kind: 'Stores', publishedAt: new Date('2026-12-06T04:01:00Z') });
    expect(parseFileName('https://x/promofull/PromoFull7290058140886-001-733-20260715-060005.gz')).toMatchObject({ fileStoreId: '733', publishedAt: new Date('2026-07-15T03:00:05Z') });
    expect(parseFileName('readme.txt')).toBeNull();
    expect(israelTime(2026, 3, 27, 12)).toEqual(new Date('2026-03-27T09:00:00Z'));
  });

  it('keeps the newest PromoFull per wanted store, and only this chain\'s files of that kind', () => {
    const e = (name: string) => ({ name, url: `u/${name}` });
    const got = newest('7290027600007', 'PromoFull', [
      e('PromoFull7290027600007-001-001-20261205-030000.gz'),
      e('PromoFull7290027600007-001-001-20261206-030000.gz'),
      e('PromoFull7290027600007-001-002-20261206-030000.gz'),
      e('Promo7290027600007-001-001-20261206-100000.gz'),
      e('PromoFull7290055700007-001-001-20261206-090000.gz'),
    ], ['001']);
    expect(got.map((f) => f.name)).toEqual(['PromoFull7290027600007-001-001-20261206-030000.gz']);
    // PriceFull (the impact measurement's regular prices) is picked the same way, never confused with PromoFull or Price
    const prices = newest('7290027600007', 'PriceFull', [e('PriceFull7290027600007-001-001-20261206-020000.gz'), e('Price7290027600007-001-001-20261206-100000.gz'), e('PromoFull7290027600007-001-001-20261206-030000.gz')], ['1']);
    expect(prices.map((f) => [f.kind, f.name])).toEqual([['PriceFull', 'PriceFull7290027600007-001-001-20261206-020000.gz']]);
  });
});

describe('adapters (fake portals)', () => {
  it('Shufersal: one category page per store; blob links unescaped', async () => {
    const link = 'https://blob.example/promofull/PromoFull7290027600007-001-001-20261206-030000.gz?sv=1&amp;sig=a%2Fb';
    const { fetch, calls } = fakeFetch({ 'https://prices.shufersal.co.il/FileObject/UpdateCategory': () => ({ body: `<a href="${link}">x</a><a href="/FileObject/UpdateCategory?catID=4">sort</a>` }) });
    const [f] = await new ShufersalAdapter({ fetch }).listFiles('PromoFull', ['1']);
    expect(calls[0].url).toBe('https://prices.shufersal.co.il/FileObject/UpdateCategory?catID=4&storeId=1');
    expect(f).toMatchObject({ fileStoreId: '1', url: 'https://blob.example/promofull/PromoFull7290027600007-001-001-20261206-030000.gz?sv=1&sig=a%2Fb' });
    await new ShufersalAdapter({ fetch }).listFiles('PriceFull', ['1']);
    expect(calls[1].url).toBe('https://prices.shufersal.co.il/FileObject/UpdateCategory?catID=2&storeId=1');
  });

  it('Rami Levy: logs in with the published public account, then lists and downloads with the session', async () => {
    const { fetch, calls } = fakeFetch({
      'https://url.publishedprices.co.il/login/user': () => ({ status: 302, body: '', cookies: ['cftpSID=abc; path=/'] }),
      'https://url.publishedprices.co.il/login': () => ({ body: '<meta name="csrftoken" content="t0"/>', cookies: ['cftpSID=pre; path=/'] }),
      'https://url.publishedprices.co.il/file/json/dir': () => ({ body: JSON.stringify({ aaData: [{ fname: 'PromoFull7290058140886-001-733-20261206-060005.gz' }, { fname: 'PromoFull7290058140886-001-733-20261205-060005.gz' }] }) }),
      'https://url.publishedprices.co.il/file/d/': () => ({ body: new Uint8Array([0x1f, 0x8b, 1]) }),
      'https://url.publishedprices.co.il/file': () => ({ body: '<meta name="csrftoken" content="t1"/>' }),
    });
    const a = new RamiLevyAdapter({ fetch });
    const [f] = await a.listFiles('PromoFull', ['733']);
    expect(f.name).toBe('PromoFull7290058140886-001-733-20261206-060005.gz');
    const login = calls.find((c) => c.url.endsWith('/login/user'))!;
    expect(new URLSearchParams(login.body)).toEqual(new URLSearchParams({ username: 'RamiLevi', password: '', csrftoken: 't0', r: '' }));
    const dir = calls.find((c) => c.url.endsWith('/file/json/dir'))!;
    expect(dir.headers.cookie).toBe('cftpSID=abc');
    expect(new URLSearchParams(dir.body).get('csrftoken')).toBe('t1');
    expect(new URLSearchParams(dir.body).get('sSearch')).toBe('PromoFull7290058140886-001-733');
    expect((await a.download(f)).length).toBe(3);
    expect(calls.at(-1)!.headers.cookie).toBe('cftpSID=abc');
  });

  it('Carrefour: reads the embedded file list and the day folder', async () => {
    const page = `<script>const files = [{"name":"PromoFull7290055700007-001-089-20261206-051112.gz","size":1},{"name":"Stores7290055700007-000-20261206-000100.xml","size":1}];\npath = '20261206';</script>`;
    const { fetch } = fakeFetch({ 'https://prices.carrefour.co.il/': () => ({ body: page }) });
    const a = new CarrefourAdapter({ fetch });
    expect((await a.listFiles('PromoFull', ['89']))[0].url).toBe('https://prices.carrefour.co.il/20261206/PromoFull7290055700007-001-089-20261206-051112.gz');
    expect((await a.listFiles('Stores'))[0].name).toBe('Stores7290055700007-000-20261206-000100.xml');
  });

  it('Victory: the JSON file list; a failed download is an error, not an empty file', async () => {
    const { fetch } = fakeFetch({
      'https://laibcatalog.co.il/webapi/api/getfiles': () => ({ body: JSON.stringify([{ fileName: 'PromoFull7290696200003-001-065-20261206-050556.gz', fileType: 'promofull' }]) }),
      'https://laibcatalog.co.il/webapi/7290696200003/': () => ({ status: 503, body: '' }),
    });
    const a = new VictoryAdapter({ fetch });
    const [f] = await a.listFiles('PromoFull', ['65']);
    expect(f.url).toBe('https://laibcatalog.co.il/webapi/7290696200003/PromoFull7290696200003-001-065-20261206-050556.gz');
    await expect(a.download(f)).rejects.toThrow('HTTP 503');
  });
});

describe('the Price kind and what each chain publishes (Phase 11 Layer 1, design note section 3)', () => {
  const RAMI = '7290058140886';
  const VIC = '7290696200003';
  const e = (name: string) => ({ name, url: `u/${name}` });

  it('hourly price deltas for Rami Levy and Victory only; every chain publishes every kind', () => {
    for (const key of Object.keys(CAPABILITIES) as ChainKey[]) {
      const a = createAdapter(key);
      expect(a.capabilities).toBe(CAPABILITIES[key]);
      expect(a.capabilities.kinds).toEqual(['PriceFull', 'Price', 'PromoFull', 'Promo', 'Stores']);
      expect(a.normalizeItem).toBeUndefined(); // no chain needs a fix-up yet: the shared parser handles the four (design note, section 6)
    }
    expect(Object.entries(CAPABILITIES).filter(([, c]) => c.priceDeltas === 'hourly').map(([k]) => k)).toEqual(['rami_levy', 'victory']);
  });

  it('lists every Price file after the watermark, oldest first, for the wanted stores only', () => {
    const since = new Date('2026-12-08T06:00:00Z'); // 08:00 Israel time
    const got = publishedAfter(VIC, 'Price', [
      e(`Price${VIC}-001-075-20261208-100500.gz`),
      e(`Price${VIC}-001-075-20261208-080500.gz`), // 06:05 UTC: after the watermark
      e(`Price${VIC}-001-075-20261208-070500.gz`), // before it
      e(`Price${VIC}-001-075-20261208-090500.gz`),
      e(`Price${VIC}-001-075-20261208-090500.gz`), // listed twice by the portal
      e(`PriceFull${VIC}-001-075-20261208-091500.gz`),
      e(`Price${VIC}-001-076-20261208-090500.gz`),
    ], since, ['75']);
    expect(got.map((f) => [f.kind, f.name.slice(-18, -3)])).toEqual([
      ['Price', '20261208-080500'],
      ['Price', '20261208-090500'],
      ['Price', '20261208-100500'],
    ]);
  });

  it('Shufersal: category 1 is Price and 3 is Promo', async () => {
    const { fetch, calls } = fakeFetch({ 'https://prices.shufersal.co.il/FileObject/UpdateCategory': () => ({ body: '' }) });
    const a = new ShufersalAdapter({ fetch });
    await a.listFiles('Price', ['1']);
    await a.listFiles('Promo', ['1']);
    expect(calls.map((c) => new URL(c.url).searchParams.get('catID'))).toEqual(['1', '3']);
  });

  it('Rami Levy: searches the Price files of one store and returns those after the watermark', async () => {
    const { fetch, calls } = fakeFetch({
      'https://url.publishedprices.co.il/login/user': () => ({ status: 302, body: '', cookies: ['cftpSID=abc; path=/'] }),
      'https://url.publishedprices.co.il/login': () => ({ body: '<meta name="csrftoken" content="t0"/>' }),
      'https://url.publishedprices.co.il/file/json/dir': () => ({
        body: JSON.stringify({ aaData: [{ fname: `Price${RAMI}-001-039-202612081100.gz` }, { fname: `Price${RAMI}-001-039-202612080900.gz` }, { fname: `Price${RAMI}-001-039-202612080500.gz` }] }),
      }),
      'https://url.publishedprices.co.il/file': () => ({ body: '<meta name="csrftoken" content="t1"/>' }),
    });
    const got = await new RamiLevyAdapter({ fetch }).listFiles('Price', ['39'], { since: new Date('2026-12-08T05:00:00Z') });
    expect(new URLSearchParams(calls.find((c) => c.url.endsWith('/file/json/dir'))!.body).get('sSearch')).toBe(`Price${RAMI}-001-039`);
    expect(got.map((f) => f.publishedAt.toISOString())).toEqual(['2026-12-08T07:00:00.000Z', '2026-12-08T09:00:00.000Z']);
  });

  it('Victory and Carrefour: without a watermark, only the newest Price file per store', async () => {
    const { fetch } = fakeFetch({
      'https://laibcatalog.co.il/webapi/api/getfiles': () => ({ body: JSON.stringify([{ fileName: `Price${VIC}-001-075-20261208-090500.gz` }, { fileName: `Price${VIC}-001-075-20261208-100500.gz` }]) }),
    });
    expect((await new VictoryAdapter({ fetch }).listFiles('Price', ['75'])).map((f) => f.name)).toEqual([`Price${VIC}-001-075-20261208-100500.gz`]);
    const page = `<script>const files = [{"name":"Price7290055700007-001-089-20261208-091112.gz"},{"name":"PriceFull7290055700007-001-089-20261208-051112.gz"}];\npath = '20261208';</script>`;
    const carrefour = new CarrefourAdapter({ fetch: fakeFetch({ 'https://prices.carrefour.co.il/': () => ({ body: page }) }).fetch });
    expect((await carrefour.listFiles('PriceFull', ['89'])).map((f) => f.kind)).toEqual(['PriceFull']);
  });
});
