import { basketOf, CENTRE, syntheticArea } from '../src/test/synthetic-area';

/**
 * pnpm --filter @grocery/api engine:measure [-- --stores 300 --products 60 --filler 0 --runs 40 --row <index>]
 *
 * Phase 11 Layer 3 speed rows (docs/PHASE11_LAYER3_DESIGN.md section 6) on the synthetic area of the golden corpus, built in this
 * process: `--stores` stores (0.03 km apart, so all within 10 km), `--products` basket products, `--filler` extra barcodes in every
 * files store's file. A fake PriceIL answers in process: no network, no real database (`:memory:`). Every store is priced before the
 * timed runs, as the background refresh leaves an area. Prints a table and, last, one JSON line. Run it alone.
 */
const arg = (n: string, d: number) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const stores = arg('stores', 300);
const runs = arg('runs', 40);
const t0 = performance.now();
const area = await syntheticArea({ stores, products: arg('products', 60), spacingKm: 9.5 / stores, fillerPerFilesStore: arg('filler', 0), env: { FAST_ENGINE: 'on' } });
const buildMs = performance.now() - t0;

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10;
};
/** `snapshot`: warm = the same basket was compared just before (every row in memory); cold = the snapshots were emptied first */
async function row(name: string, engine: 'on' | 'off', lines: number, snapshot: 'warm' | 'cold' | null) {
  area.s.env.FAST_ENGINE = engine;
  const ms: number[] = [];
  let considered = 0;
  const engines = new Set<string>();
  const ages = new Set<boolean>();
  for (let r = -3; r < runs; r++) {
    const payload = { items: basketOf(area, `m${lines}:${r}`, lines), location: CENTRE, radiusKm: 10 };
    if (snapshot === 'warm') await area.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
    if (snapshot === 'cold') area.snapshots.invalidate('all');
    const t = performance.now();
    const res = await area.app.inject({ method: 'POST', url: '/v1/baskets/compare', payload });
    const dt = performance.now() - t;
    if (res.statusCode !== 200) throw new Error(`${name}: ${res.statusCode} ${res.body.slice(0, 300)}`);
    if (r < 0) continue; // warm-up
    ms.push(dt);
    const body = res.json();
    considered = body.meta.fullBasket?.candidateStores ?? considered;
    engines.add(body.meta.engine);
    ages.add(body.meta.snapshotAgeMs !== null);
  }
  const served = snapshot === null ? '-' : [...ages].map((a) => (a ? 'memory' : 'database')).join('/');
  return { row: name, engine: [...engines].join('/'), reads: served, stores: considered, p50: pct(ms, 50), p95: pct(ms, 95), n: ms.length };
}

const ROWS = [
  [`fast, 50 items, warm snapshot`, 'on', 50, 'warm'],
  [`fast, 50 items, cold (slice read)`, 'on', 50, 'cold'],
  [`classic, 50 items`, 'off', 50, null],
  [`fast, 3 items, warm snapshot`, 'on', 3, 'warm'],
  [`classic, 3 items`, 'off', 3, null],
] as const;
const only = arg('row', -1); // one row only (profiling): its index
const rows: Array<Record<string, unknown>> = [];
for (const [i, [name, engine, lines, snapshot]] of ROWS.entries()) if (only < 0 || only === i) rows.push(await row(name, engine, lines, snapshot));
// R2: the first store on screen through the stream (GET /v1/compare/stream over a real local socket), snapshot warm. The client runs
// in a worker thread with its own event loop, as a browser or phone is its own process: a client on the API's event loop could
// read the first event only once the server had finished the whole answer.
const CLIENT = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const { base, payloads } = workerData;
  const first = [], done = [];
  for (let r = 0; r < payloads.length; r++) {
    const payload = payloads[r];
    await (await fetch(base + '/v1/baskets/compare', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).text(); // warm
    const q = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const t = performance.now();
    const res = await fetch(base + '/v1/compare/stream?q=' + q);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let text = '', f = NaN;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      text += dec.decode(value, { stream: true });
      if (Number.isNaN(f) && text.includes('event: progress')) f = performance.now() - t;
    }
    if (!text.includes('event: done')) throw new Error('stream ' + r + ': no done event');
    if (r < 3) continue; // warm-up
    first.push(Number.isNaN(f) ? performance.now() - t : f);
    done.push(performance.now() - t);
  }
  parentPort.postMessage({ first, done });
})().catch((e) => parentPort.postMessage({ error: String(e) }));
`;
async function streamRow(lines: number) {
  area.s.env.FAST_ENGINE = 'on';
  const base = await area.app.listen({ port: 0, host: '127.0.0.1' });
  const payloads = Array.from({ length: runs + 3 }, (_, r) => ({ items: basketOf(area, `s${lines}:${r - 3}`, lines), location: CENTRE, radiusKm: 10 }));
  const { Worker } = await import('node:worker_threads');
  const out = await new Promise<{ first: number[]; done: number[]; error?: string }>((resolve, reject) => {
    const w = new Worker(CLIENT, { eval: true, workerData: { base, payloads } });
    w.once('message', resolve);
    w.once('error', reject);
  });
  if (out.error) throw new Error(out.error);
  return [
    { row: `stream, ${lines} items: first store`, engine: 'fast', reads: 'memory', stores, p50: pct(out.first, 50), p95: pct(out.first, 95), n: out.first.length },
    { row: `stream, ${lines} items: whole answer`, engine: 'fast', reads: 'memory', stores, p50: pct(out.done, 50), p95: pct(out.done, 95), n: out.done.length },
  ];
}
if (only < 0 || only === ROWS.length) rows.push(...(await streamRow(50)));
console.table(rows);
console.log(JSON.stringify({ stores, areaBuildMs: Math.round(buildMs), snapshots: area.snapshots.stats(), rows }));
await area.close();
