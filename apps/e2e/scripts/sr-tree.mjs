#!/usr/bin/env node
/**
 * What a screen reader is given (Phase 8), for review next to a real NVDA pass: for the two journeys, every Tab stop's role, name
 * and state as Chrome's accessibility tree computes them (the data NVDA reads out in focus mode), the live-region text, and the
 * accessibility tree of each screen (what browse mode walks). It is not NVDA: it does not show NVDA's own phrasing or its
 * browse-mode commands; docs/ACCESSIBILITY.md has the checklist for the pass with NVDA itself.
 *
 *   node apps/e2e/scripts/sr-tree.mjs [--web http://localhost:3000] > transcript.md
 *
 * Starts its own demo API on a throw-away database (DATABASE_PATH=:memory:) unless --api URL is given (demo-api.mjs);
 * needs a web server, as for axe.mjs.
 */
import { demoApi } from './demo-api.mjs';
import { arg, launch, newContext } from './ui-setup.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
await demoApi({ web: WEB });
const browser = await launch();
const ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
await ctx.route('**/v1/geocode**', (r) => r.fulfill({ json: { items: [{ label: 'דיזנגוף 50, תל אביב', location: { lat: 32.0809, lng: 34.7806 } }] } }));
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Accessibility.enable');

const out = [];
const log = (s = '') => out.push(s);

/** the focused element as the accessibility tree has it: role, name, states */
async function focusedNode() {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  // the document node is "focused" too while anything inside it has focus: take the innermost focused node
  const f = nodes.filter((n) => n.properties?.some((p) => p.name === 'focused' && p.value.value)).pop();
  if (!f) return '(nothing focused)';
  const prop = (k) => f.properties?.find((p) => p.name === k)?.value.value;
  const states = [prop('checked') !== undefined && `checked=${prop('checked')}`, prop('expanded') !== undefined && `expanded=${prop('expanded')}`, prop('level') && `level ${prop('level')}`, prop('disabled') && 'disabled']
    .filter(Boolean)
    .join(', ');
  return `${f.role?.value} "${(f.name?.value ?? '').replace(/\s+/g, ' ').trim()}"${states ? ` (${states})` : ''}`;
}
async function tab(n, label) {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    log(`| ${label} Tab | ${await focusedNode()} |`);
  }
}
async function key(k, label) {
  await page.keyboard.press(k);
  await page.waitForTimeout(400);
  log(`| ${label} ${k} | ${await focusedNode()} |`);
}
const live = () => page.getByTestId('results-announcer').textContent();
async function tree(title, selector = 'main') {
  log(`\n### ${title}\n\n\`\`\`yaml\n${(await page.locator(selector).first().ariaSnapshot()).trim()}\n\`\`\``);
}

// ---- journey 1: a new user, keyboard only
log('## Journey 1: new user (keyboard only)\n\n| Step | Focus: role "name" (state) |\n|---|---|');
await page.goto(WEB + '/');
await page.getByTestId('onboarding-basket').waitFor();
await tab(6, 'onboarding');
await tree('Onboarding (main)');
log('\n| Step | Focus: role "name" (state) |\n|---|---|');
await page.getByLabel('כתובת או עיר').focus();
await page.keyboard.type('דיזנגוף 50 תל אביב');
await key('Enter', 'address');
await page.getByTestId('option-card').first().waitFor({ timeout: 60_000 });
await page.getByTestId('progress').waitFor({ state: 'detached', timeout: 60_000 });
log(`\nLive region after the comparison: "${await live()}"\n\n| Step | Focus: role "name" (state) |\n|---|---|`);
await tab(12, 'results');
await tree('Results: the first store card', '[data-testid=option-card] >> nth=0');
await tree('Results: the map stand-in', '[data-testid=map-summary]');

// ---- journey 2: a returning user
log('\n## Journey 2: returning user\n\n| Step | Focus: role "name" (state) |\n|---|---|');
await page.reload();
await page.getByTestId('option-card').first().waitFor();
await tab(2, 'page load');
await key('Enter', 'skip link');
await tab(3, 'results');
const before = await live();
await page.getByTestId('ranking-mode').locator('[aria-checked=true]').focus();
await key('ArrowLeft', 'ranking');
await page.waitForFunction((b) => document.querySelector('[data-testid=results-announcer]')?.textContent !== b && /עודכנו/.test(document.querySelector('[data-testid=results-announcer]')?.textContent ?? ''), before, { timeout: 30_000 });
log(`\nLive region after the auto-refresh: "${await live()}"\n\n| Step | Focus: role "name" (state) |\n|---|---|`);
await page.getByTestId('open-clubs-sheet').focus();
await key('Enter', 'clubs');
await tab(6, 'clubs sheet');
await tree('Clubs sheet', 'dialog[open]');
log('\n| Step | Focus: role "name" (state) |\n|---|---|');
await key('Escape', 'clubs sheet');
await page.getByTestId('open-location-sheet').focus();
await key('Enter', 'location');
await tree('Location sheet', 'dialog[open]');
log('\n| Step | Focus: role "name" (state) |\n|---|---|');
await key('Escape', 'location sheet');

await page.goto(WEB + '/basket');
await page.locator('ul.list li').first().waitFor();
await tree('Basket');
await page.goto(WEB + '/store/0');
await page.getByTestId('item-row').first().waitFor();
await tree('Store detail: the first two items', '[data-testid=item-row] >> nth=0');

await browser.close();
console.log(out.join('\n'));
