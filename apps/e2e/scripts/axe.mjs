#!/usr/bin/env node
/**
 * axe-core scan of every page (WCAG 2.0/2.1/2.2 A + AA and best practices) on demo data, in light and dark mode, mobile viewport.
 * Prints a Markdown table and, with --json FILE, writes every violation (rule, impact, node count, first target).
 *
 *   node apps/e2e/scripts/axe.mjs [--web http://localhost:3000] [--json out.json]
 *
 * Needs a running API (PRICE_PROVIDER=mock) and web build, as for measure.mjs. Pages that open a bottom sheet are scanned with the
 * sheet open as well (from v0.6.0; skipped when the page has no such button).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arg, basketPath, buildState, launch, newContext } from './ui-setup.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
const JSON_OUT = arg('json', null);
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function scan(page) {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, target: v.nodes[0]?.target.join(' ') ?? '' }));
  }, TAGS);
}

// v0.7: the home page is the results and the basket is /basket; '/results' redirects to '/'
const BASKET = await basketPath(WEB);
const PAGES = [
  { name: `${BASKET} (basket)`, path: BASKET },
  { name: '/location', path: '/location' },
  { name: '/results', path: '/results', ready: '[data-testid=option-card]' },
  { name: '/results + location sheet', path: '/results', ready: '[data-testid=option-card]', sheet: 'open-location-sheet' },
  { name: '/results + clubs sheet', path: '/results', ready: '[data-testid=option-card]', sheet: 'open-clubs-sheet' },
  { name: '/store/0', path: '/store/0', ready: '[data-testid=item-row]' },
  { name: '/account', path: '/account' },
];

const browser = await launch();
const out = {};
for (const scheme of ['light', 'dark']) {
  // a new user's home page (v0.7: the onboarding card with the sample basket), before any state exists
  if (BASKET === '/basket') {
    const fresh = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
    const p0 = await fresh.newPage();
    await p0.goto(WEB + '/', { waitUntil: 'load' });
    await p0.waitForSelector('[data-testid=onboarding-basket]', { timeout: 15_000 });
    out[`${scheme} / (new user: onboarding)`] = await scan(p0);
    await fresh.close();
  }
  const ctx = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await buildState(page, WEB);
  for (const p of PAGES) {
    await page.goto(WEB + p.path, { waitUntil: 'load' });
    if (p.ready) await page.waitForSelector(p.ready, { timeout: 30_000 });
    // the results map draws its markers when the browser is idle (from v0.6.0): scan it with its markers
    if (p.path === '/results') await page.waitForSelector('.leaflet-marker-icon', { timeout: 10_000 });
    if (p.sheet) {
      const opener = page.getByTestId(p.sheet);
      if ((await opener.count()) === 0) continue;
      await opener.click();
      await page.waitForSelector('dialog[open]');
    }
    await page.waitForTimeout(300);
    out[`${scheme} ${p.name}`] = await scan(page);
  }
  await ctx.close();
}
await browser.close();

console.log('| Page | Violations |\n|---|---|');
for (const [k, v] of Object.entries(out))
  console.log(`| ${k} | ${v.length === 0 ? '0' : v.map((x) => `${x.id} (${x.impact}, ${x.nodes} nodes: \`${x.target}\`)`).join('; ')} |`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 2));
