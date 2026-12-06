#!/usr/bin/env node
/**
 * Touch-target audit (docs/DESIGN_BRIEF.md, Touch targets): every interactive element on every screen and sheet state, on the
 * 390 px phone viewport, must take a tap anywhere in a 44 px circle centred on it (the square's inscribed circle, so a 44 px pill
 * with rounded corners passes). Measured by hit-testing, not by the box size, so a hit area extended with padding or a
 * pseudo-element counts, and a neighbour that steals part of the circle does not.
 *
 *   node apps/e2e/scripts/targets.mjs [--web http://localhost:3000] [--json out.json]
 *
 * Starts its own demo API on a throw-away database (DATABASE_PATH=:memory:) unless --api URL is given (demo-api.mjs);
 * needs a web server, as for axe.mjs. Exits 1 when a target falls short.
 */
import { writeFileSync } from 'node:fs';
import { demoApi } from './demo-api.mjs';
import { arg, buildState, launch, newContext } from './ui-setup.mjs';
import { STATES, openState } from './states.mjs';
import { targetAudit as audit } from './a11y-audit.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
await demoApi({ web: WEB });
const JSON_OUT = arg('json', null);
const SIZE = 44;

const browser = await launch();
const results = {};
const fresh = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
const p0 = await fresh.newPage();
await p0.goto(WEB + '/');
await p0.waitForSelector('[data-testid=onboarding-basket]');
results['/ (new user: onboarding)'] = await p0.evaluate(audit, SIZE);
await fresh.close();

const ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
const page = await ctx.newPage();
await buildState(page, WEB);
for (const s of STATES) {
  await openState(page, WEB, s);
  results[s.name] = await page.evaluate(audit, SIZE);
}
await ctx.close();
await browser.close();

let failures = 0;
console.log('| Screen | Targets | Below 44×44 |\n|---|---|---|');
for (const [k, list] of Object.entries(results)) {
  const bad = list.filter((t) => !t.ok && !t.disabled);
  failures += bad.filter((t) => !t.inline).length;
  console.log(`| ${k} | ${list.length} | ${bad.length === 0 ? '0' : bad.map((t) => `${t.el} ${t.box}${t.inline ? ' (inline link)' : ''}`).join('; ')} |`);
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 2));
process.exit(failures ? 1 : 0);
