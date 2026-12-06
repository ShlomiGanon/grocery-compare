#!/usr/bin/env node
/**
 * axe-core scan of every page (WCAG 2.0/2.1/2.2 A + AA and best practices) on demo data, in light and dark mode, mobile viewport.
 * Prints a Markdown table and, with --json FILE, writes every violation (rule, impact, node count, first target).
 *
 *   node apps/e2e/scripts/axe.mjs [--web http://localhost:3000] [--json out.json]
 *
 * Starts its own demo API on a throw-away database (DATABASE_PATH=:memory:) unless --api URL is given (demo-api.mjs);
 * needs a web build, as for measure.mjs. The screens and sheet states are scripts/states.mjs
 * (from v0.8.0; the e2e suite tests/accessibility.spec.ts runs the same scan in CI).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { demoApi } from './demo-api.mjs';
import { arg, basketPath, buildState, launch, newContext } from './ui-setup.mjs';
import { STATES, openState } from './states.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
await demoApi({ web: WEB });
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

// every screen and sheet state (scripts/states.mjs, shared with targets.mjs and the e2e accessibility suite); v0.7+ routes
const BASKET = await basketPath(WEB);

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
  for (const st of STATES) {
    await openState(page, WEB, st);
    out[`${scheme} ${st.name}`] = await scan(page);
  }
  await ctx.close();
}
await browser.close();

console.log('| Page | Violations |\n|---|---|');
for (const [k, v] of Object.entries(out))
  console.log(`| ${k} | ${v.length === 0 ? '0' : v.map((x) => `${x.id} (${x.impact}, ${x.nodes} nodes: \`${x.target}\`)`).join('; ')} |`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 2));
