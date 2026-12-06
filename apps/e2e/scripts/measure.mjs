#!/usr/bin/env node
/**
 * Measures the latency of every main user action and prints a Markdown table (p50 / p95 / max).
 *
 *   node apps/e2e/scripts/measure.mjs --demo [--api http://localhost:4000] [--web http://localhost:3000] [--runs 10] [--json out.json]
 *   node apps/e2e/scripts/measure.mjs --real [...]
 *
 * --demo starts its own API on demo data with a throw-away database (DATABASE_PATH=:memory:, raised rate limits) on port 4000 and
 * stops it at the end (demo-api.mjs); --api URL uses an API already running there instead. --real does not start one: run an API
 * with PRICE_PROVIDER=priceil (the real database) at --api (default http://localhost:4000). Either way, run a web build whose
 * NEXT_PUBLIC_API_URL points at that same API. Prefer a production web build (`next build && next start`): a dev server
 * compiles pages on first visit and inflates the page-load numbers. The script runs more comparisons per minute than the
 * default COMPARE_RATE_LIMIT_MAX (30) allows: an API you start yourself needs e.g. COMPARE_RATE_LIMIT_MAX=1000 RATE_LIMIT_MAX=1000.
 * Root shortcut: pnpm measure -- --demo
 *
 * --real: every uncached comparison costs about 10 of the 20 requests PriceIL allows per minute on the free plan, so first comparisons
 * are limited to 3 areas and UI comparisons to 2 per action; with so few samples the p95 column is indicative only. The areas are
 * fixed (Tel Aviv, Jerusalem, Haifa): the first run against a fresh server measures cold comparisons, a later run the same areas warm.
 * Each run reports the real HTTP requests the API made (meta.sourceCalls.networkRequests), which shows whether a run was really uncached.
 * The cold path is the "uncached" API row. Before the timed UI comparisons, the basket and radii the UI uses are compared through the
 * API until the answer is complete (at most 5 tries), so the UI rows measure repeats, as for a user who compared the same thing just before.
 *
 * Every UI comparison row also reports, per action, the comparison requests the page sent and the price-source requests the API made
 * for them (meta.sourceCalls.networkRequests of each answer). Since v0.4.0 a change of radius, club or ranking mode re-runs the
 * comparison by itself (400 ms debounce, no tap); against an older UI the script taps "השוואת חנויות" as before, so the same script
 * measures both.
 */
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { demoApi } from './demo-api.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const MODE = flag('real') ? 'real' : flag('demo') ? 'demo' : null;
if (!MODE) {
  console.error('usage: measure.mjs --demo|--real [--api URL] [--web URL] [--runs N] [--json FILE]');
  process.exit(2);
}
const WEB = opt('web', 'http://localhost:3000').replace(/\/$/, '');
// --demo: its own API on a throw-away database unless --api is given; --real: the API at --api (default :4000) with the real database
const { url: API } = await demoApi({ web: WEB, start: MODE === 'demo' });
const RUNS = Number(opt('runs', MODE === 'real' ? 5 : 10));
const UNCACHED_RUNS = MODE === 'real' ? 3 : Math.min(RUNS, 8);
const UI_COMPARE_RUNS = MODE === 'real' ? 2 : RUNS;
const JSON_OUT = opt('json', null);

// demo data covers these cities only (see apps/api/src/providers/mock/mock-provider.ts); the real data covers the whole country
const DEMO_PLACES = [
  [32.0809, 34.7806], [32.0684, 34.8248], [32.0714, 34.8127], [32.0158, 34.7874],
  [32.0841, 34.8878], [31.7683, 35.2137], [32.794, 34.9896], [31.253, 34.7915],
];
const REAL_PLACES = [
  [32.0809, 34.7806], [31.7683, 35.2137], [32.794, 34.9896], [31.253, 34.7915], [31.9642, 34.8044],
  [32.0841, 34.8878], [32.3215, 34.8532], [31.8014, 34.6435], [32.0158, 34.7874], [31.8928, 34.8113],
];
const QUERIES = MODE === 'real' ? ['חלב תנובה', 'לחם', 'ביצים'] : ['חלב', 'לחם', 'ביצים'];

const rows = [];
const stat = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: s[s.length - 1] };
};
const fmt = (ms) => (ms === undefined ? '–' : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
function record(action, samples, note = '', counts = null) {
  if (!samples.length) return rows.push({ action, n: 0, note: note || 'not measured' });
  rows.push({ action, ...stat(samples), note, ...(counts ? { counts } : {}) });
}
/** per-action request counts of a UI comparison row: compare requests sent by the page, price-source requests made by the API */
const perAction = (runs) => ({
  compareRequests: runs.reduce((n, r) => n + r.compareRequests, 0) / runs.length,
  sourceRequests: runs.reduce((n, r) => n + r.sourceRequests, 0) / runs.length,
  maxSourceRequests: Math.max(...runs.map((r) => r.sourceRequests)),
});
const countsNote = (c) => `per action: ${c.compareRequests} compare request(s), ${c.sourceRequests} price-source requests (max ${c.maxSourceRequests})`;

async function api(method, path, body, token) {
  const res = await fetch(API + '/v1' + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (res.status === 429) throw new Error(`the API rate-limited the measurement (${method} ${path}); start it with COMPARE_RATE_LIMIT_MAX=1000 RATE_LIMIT_MAX=1000`);
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
async function timed(fn) {
  const t = performance.now();
  const r = await fn();
  return [performance.now() - t, r];
}

async function measureApi() {
  const health = await api('GET', '/health');
  const expected = MODE === 'real' ? 'priceil' : 'mock';
  if (health.json?.provider !== expected) {
    console.error(`the API at ${API} runs provider "${health.json?.provider}", but --${MODE} needs "${expected}"`);
    process.exit(2);
  }
  const { json: auth } = await api('POST', '/auth/anonymous', {});
  const token = auth.token;

  const search = [];
  const productIds = [];
  for (const q of QUERIES) {
    const [ms, r] = await timed(() => api('GET', `/products/search?q=${encodeURIComponent(q)}&limit=10`, undefined, token));
    search.push(ms);
    const first = r.json?.items?.[0];
    if (first) productIds.push(first.id);
  }
  record('API: product search (first query, may hit the source)', search, MODE === 'real' ? 'one sample per query; a cache miss calls PriceIL' : '');
  if (!productIds.length) throw new Error('product search returned nothing; is the database set up?');

  // fixed areas, so a later run measures the same areas once the price cache has warmed (the first run of a fresh server is cold)
  const places = (MODE === 'real' ? REAL_PLACES : DEMO_PLACES).slice(0, UNCACHED_RUNS);
  const body = ([lat, lng]) => ({ items: productIds.map((productId) => ({ productId, qty: 1 })), location: { lat, lng }, radiusKm: 3, preferences: { clubs: [], distanceWeight: 0.5 }, topN: 5 });
  /** how much of the area an answer covers: stores fully priced / stores in range, and whether it was partial */
  const coverage = (rs) => {
    const checked = rs.reduce((n, r) => n + (r.meta?.fullBasket?.checkedStores ?? 0), 0);
    const inRange = rs.reduce((n, r) => n + (r.meta?.candidateStores ?? 0), 0);
    const partial = rs.filter((r) => r.partial).length;
    return `${partial} of ${rs.length} answers partial; stores priced ${checked} of ${inRange} in range`;
  };

  const first = [];
  const firstAnswers = [];
  let requests = 0;
  for (const p of places) {
    const [ms, r] = await timed(() => api('POST', '/baskets/compare', body(p), token));
    if (r.status !== 200) throw new Error(`compare failed: HTTP ${r.status} ${JSON.stringify(r.json?.error ?? {})}`);
    first.push(ms);
    firstAnswers.push(r.json);
    requests += r.json.meta?.sourceCalls?.networkRequests ?? 0;
  }
  record(`API: compare, ${productIds.length} items, first comparison per area (${places.length} areas)`, first, `${MODE === 'real' ? `limited to ${UNCACHED_RUNS} runs; ${requests} PriceIL requests; ` : ''}${coverage(firstAnswers)}`);

  const repeat = [];
  const repeatAnswers = [];
  for (let i = 0; i < RUNS; i++) {
    const [ms, r] = await timed(() => api('POST', '/baskets/compare', body(places[0]), token));
    repeat.push(ms);
    repeatAnswers.push(r.json);
  }
  record(`API: compare, ${productIds.length} items, repeat (same area again)`, repeat, coverage(repeatAnswers));

  // streaming: time until the first progress event that has a store in it (what the user sees first)
  const stream = [];
  for (const p of places) {
    const t = performance.now();
    const res = await fetch(`${API}/v1/compare/stream?q=${Buffer.from(JSON.stringify(body(p))).toString('base64url')}`);
    if (!res.ok || !res.body) break; // a server older than v0.2.0 has no stream
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let seen = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null');
        if (seen === null && data?.options?.length) seen = performance.now() - t;
      }
    }
    if (seen !== null) stream.push(seen);
  }
  record('API: stream, first store shown (GET /v1/compare/stream)', stream, stream.length ? `${stream.length} of ${places.length} areas showed a store` : 'no store in any stream (or no stream endpoint)');
  return { productQuery: QUERIES[0], place: places[0] };
}

const lcpInit = () => {
  window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
};

/** types a query and waits for ITS search answer to be rendered (the search is debounced: the list on screen may still be the previous query's) */
async function search(page, q) {
  await page.fill('input[type=search]', ''); // the same text again would not start a new search
  const answer = page.waitForResponse((r) => r.url().includes('/v1/products/search') && new URL(r.url()).searchParams.get('q') === q);
  await page.fill('input[type=search]', q);
  await answer;
  await page.waitForTimeout(50);
}

/**
 * Compares the basket the UI holds (read from the app's saved state) through the API until the answer is complete (not partial), at
 * most 5 times: the timed UI comparisons that follow are then repeats, as for a user who compared the same thing a moment ago.
 */
async function warm(page, radii) {
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem('gc_state_v1') || '{}'));
  const { json: auth } = await api('POST', '/auth/anonymous', {});
  const tries = [];
  for (const radiusKm of radii) {
    let n = 0;
    for (; n < 5; n++) {
      const r = await api('POST', '/baskets/compare', { items: st.basket.map((l) => ({ productId: l.productId, qty: l.qty })), location: { lat: st.location.lat, lng: st.location.lng }, radiusKm, preferences: { clubs: [], distanceWeight: 0.5 }, topN: 5 }, auth.token);
      if (r.status === 200 && !r.json.partial) break;
    }
    tries.push(`${radiusKm} km: ${n < 5 ? `complete after ${n + 1}` : 'still partial after 5'}`);
  }
  return tries.join(', ');
}

// the results page posts to /v1/baskets/compare, or streams from /v1/compare/stream when the server fetches prices live
const isCompare = (url) => url.includes('/v1/baskets/compare') || url.includes('/v1/compare/stream');
/** the price-source requests the API made for one comparison answer (POST body, or the stream's final "done" event) */
async function sourceRequestsOf(response) {
  try {
    const text = await response.text();
    const done = text.includes('event: ') ? /event: done\ndata: (.*)/.exec(text)?.[1] : text;
    return JSON.parse(done ?? 'null')?.meta?.sourceCalls?.networkRequests ?? 0;
  } catch {
    return 0; // cancelled by a newer comparison: no answer
  }
}
const RESULT_SELECTOR = '[data-testid=option-card], [data-testid=partial-banner], [data-testid=no-full-basket], [data-testid=nothing-found], [data-testid=no-stores-real], [data-testid=no-stores-demo], .notice.err';
async function waitResults(page) {
  await page.waitForSelector('[data-testid=progress]', { state: 'detached', timeout: 180_000 });
  await page.waitForSelector(RESULT_SELECTOR, { timeout: 180_000 });
}

/**
 * Times one UI comparison: `trigger` starts it (a tap, or since v0.4.0 a settings change that re-runs it by itself), `done` waits
 * until its outcome is on screen. Counts the comparison requests the page sent meanwhile and the price-source requests behind them.
 */
async function timedCompare(page, trigger, done = waitResults) {
  const responses = [];
  let sent = 0;
  const onReq = (r) => isCompare(r.url()) && sent++;
  const onRes = (r) => isCompare(r.url()) && responses.push(r);
  page.on('request', onReq);
  page.on('response', onRes);
  const t = performance.now();
  const response = page.waitForResponse((r) => isCompare(r.url()), { timeout: 180_000 });
  await trigger();
  await response;
  await done(page);
  const ms = performance.now() - t;
  await page.waitForTimeout(600); // a second request within the debounce window would show up here
  page.off('request', onReq);
  page.off('response', onRes);
  let source = 0;
  for (const r of responses) source += await sourceRequestsOf(r);
  return { ms, compareRequests: sent, sourceRequests: source };
}

/** the Location page: a UI older than v0.4.0 needs the "compare" tap; since v0.4.0 the change itself re-runs the comparison */
async function compareOnLocation(page, change) {
  await page.waitForSelector('text=מיקום נבחר'); // the saved state is loaded: the button shows what it will do
  const tap = page.locator('button:has-text("השוואת חנויות")');
  const auto = (await tap.count()) === 0;
  return timedCompare(
    page,
    async () => {
      await change();
      if (!auto) await tap.click();
    },
    async (p) => {
      if (auto) await p.click('button:has-text("לתוצאות")'); // the results are already current: open them
      await waitResults(p);
    },
  );
}

async function measureUi({ productQuery, place }) {
  // v0.7 moved the basket to /basket and made the home page the results; older UIs: basket on /, results on /results
  const v07 = (await fetch(WEB + '/basket')).ok;
  const BASKET = v07 ? '/basket' : '/';
  const RESULTS = v07 ? '/' : '/results';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'he-IL', geolocation: { latitude: place[0], longitude: place[1] }, permissions: ['geolocation'] });
  await ctx.addInitScript(lcpInit);
  await ctx.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 204, body: '' })); // map tiles are third-party and not ours to time
  const page = await ctx.newPage();
  page.setDefaultTimeout(60_000);

  // basket: add / remove (local actions)
  const add = [];
  const remove = [];
  await page.goto(WEB + BASKET);
  await search(page, productQuery);
  await page.waitForSelector('ul.list li button:has-text("הוספה")');
  for (let i = 0; i < RUNS; i++) {
    let t = performance.now();
    await page.click('ul.list li button:has-text("הוספה") >> nth=0');
    await page.waitForSelector('button[aria-label^="הסר"]');
    add.push(performance.now() - t);
    t = performance.now();
    await page.click('button[aria-label^="הסר"] >> nth=0');
    await page.waitForSelector('button[aria-label^="הסר"]', { state: 'detached' });
    remove.push(performance.now() - t);
  }
  record('UI: add product to basket (tap → line shown)', add);
  record('UI: remove product (tap → line gone)', remove);

  // build the measuring basket
  for (const q of QUERIES) {
    await search(page, q);
    await page.waitForSelector('ul.list li button:has-text("הוספה"), ul.list li button:has-text("בסל")');
    const btn = page.locator('ul.list li button:has-text("הוספה")').first();
    if (await btn.count()) await btn.click();
  }

  // location: tap "use my location" → selected
  const loc = [];
  await page.goto(WEB + '/location');
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    await page.click('button:has-text("במיקום שלי")');
    await page.waitForSelector('text=מיקום נבחר');
    loc.push(performance.now() - t);
  }
  record('UI: set location with GPS (tap → selected)', loc, 'browser geolocation is emulated');

  // the UI comparisons below repeat what was just compared: warm exactly that basket and those radii first
  const warmNote = await warm(page, [4, 6]);

  // the first comparison (the "compare" tap on the Location page): later changes are refreshes of a result
  await page.goto(WEB + '/location');
  await page.waitForSelector('text=מיקום נבחר');
  await page.locator('input[type=range]').first().fill('6');
  await timedCompare(page, () => page.click('button:has-text("השוואת חנויות")'));

  // radius change → results on screen (v0.4.0: no compare tap; older: tap "השוואת חנויות")
  const radius = [];
  for (let i = 0; i < UI_COMPARE_RUNS; i++) {
    await page.goto(WEB + '/location');
    await page.waitForSelector('text=מיקום נבחר');
    radius.push(await compareOnLocation(page, () => page.locator('input[type=range]').first().fill(String(4 + (i % 2) * 2))));
  }
  const rc = perAction(radius);
  record('UI: change radius → results shown', radius.map((r) => r.ms), `${MODE === 'real' ? `limited to ${UI_COMPARE_RUNS} runs; ` : ''}warmed (${warmNote}); ${countsNote(rc)}`, rc);

  // club toggle + compare (clubs exist only in demo data)
  const club = [];
  if (MODE === 'demo') {
    for (let i = 0; i < UI_COMPARE_RUNS; i++) {
      await page.goto(WEB + '/location');
      const box = page.locator('label:has(input[type=checkbox])').filter({ hasText: 'מועדון' }).first().locator('input');
      await box.waitFor();
      club.push(await compareOnLocation(page, () => box.setChecked(i % 2 === 0)));
    }
  }
  const cc = club.length ? perAction(club) : null;
  record('UI: toggle a loyalty club → results shown', club.map((r) => r.ms), MODE === 'real' ? 'n/a: the real data source has no clubs' : countsNote(cc), cc);

  // compare again from the results page ("רענון"): same area, so the source answers from cache
  const refresh = [];
  await page.goto(WEB + RESULTS);
  for (let i = 0; i < RUNS; i++) refresh.push(await timedCompare(page, () => page.click('button:has-text("רענון")')));
  const fc = perAction(refresh);
  record('UI: compare again, cached (tap "רענון" → results shown)', refresh.map((r) => r.ms), `warmed (${warmNote}); ${countsNote(fc)}`, fc);

  // ranking mode (v0.4.0): a tap on the segmented control re-ranks; the prices are the same, so the source answers from cache
  const modes = [];
  if (await page.locator('[data-testid=ranking-mode]').count()) {
    const order = ['הכי קרוב', 'משוקלל', 'הכי זול'];
    for (let i = 0; i < RUNS; i++) modes.push(await timedCompare(page, () => page.click(`[data-testid=ranking-mode] >> text=${order[i % 3]}`)));
  }
  const mc = modes.length ? perAction(modes) : null;
  record('UI: switch ranking mode → re-ranked results (no tap)', modes.map((r) => r.ms), mc ? `includes the 400 ms debounce; ${countsNote(mc)}` : 'n/a: no ranking modes before v0.4.0', mc);

  // page loads (largest contentful paint), with the state built above in localStorage
  for (const [route, label] of [[BASKET, 'basket'], ['/location', 'location'], [RESULTS, 'results (saved result)'], ['/store/0', 'store detail'], ['/account', 'account']]) {
    const lcp = [];
    for (let i = 0; i < RUNS; i++) {
      await page.goto(WEB + route, { waitUntil: 'load' });
      await page.waitForTimeout(300);
      lcp.push(await page.evaluate(() => window.__lcp || performance.getEntriesByType('navigation')[0].loadEventEnd));
    }
    record(`Page load ${route} — ${label} (LCP)`, lcp);
  }
  await browser.close();
}

const started = new Date();
const ctx = await measureApi();
await measureUi(ctx);

const header = `Measured ${started.toISOString().slice(0, 16).replace('T', ' ')} UTC, mode --${MODE}, API ${API}, web ${WEB}, ${RUNS} runs per action unless noted.`;
const table = [
  '| Action | n | p50 | p95 | max | Notes |',
  '|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.action} | ${r.n} | ${fmt(r.p50)} | ${fmt(r.p95)} | ${fmt(r.max)} | ${r.note} |`),
].join('\n');
console.log(header + '\n\n' + table);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ mode: MODE, started, api: API, web: WEB, rows }, null, 2));
