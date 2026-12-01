#!/usr/bin/env node
/**
 * Screenshots of the results list and the settings (location) sheet, light and dark, mobile (390×844 @2x) and desktop (1280×800),
 * on demo data in Tel Aviv. The app is Hebrew right-to-left, so every screenshot is RTL.
 *
 *   node apps/e2e/scripts/visual.mjs [--web http://localhost:3000] [--out docs/screenshots/v0.6]
 *
 * Needs a running API (PRICE_PROVIDER=mock) and web build, as for measure.mjs. Animations are turned off (reduced motion) so every
 * capture shows the settled state.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { arg, buildState, launch, newContext } from './ui-setup.mjs';

const WEB = arg('web', 'http://localhost:3000').replace(/\/$/, '');
const OUT = arg('out', 'docs/screenshots/v0.6');
mkdirSync(OUT, { recursive: true });

const browser = await launch();
for (const size of ['mobile', 'desktop']) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await newContext(browser, { size, scheme, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await buildState(page, WEB);
    await page.goto(WEB + '/results');
    await page.waitForSelector('[data-testid=option-card]');
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `results-${scheme}-${size}.png`), fullPage: size === 'mobile' });
    await page.getByTestId('open-location-sheet').click();
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `settings-sheet-${scheme}-${size}.png`) });
    await ctx.close();
    console.log(`${size} ${scheme}: done`);
  }
}
await browser.close();
