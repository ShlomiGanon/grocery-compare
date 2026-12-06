import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Tap counts for the two journeys (README, "Journeys"), on demo data, mobile size:
 *   1. new user → first results (a fresh browser: no basket, no location, nothing compared)
 *   2. returning user → results (the same browser opening the app again)
 * A tap = a trusted pointerdown (taps into a text field count; typing does not). The browser's own location-permission prompt is
 * not part of the page and is listed separately ("+1 prompt") where the journey uses the device location.
 * The script drives whichever UI it finds, so the same file measures an older build (before) and this one (after):
 *   v0.7+: the home page is the results, with an onboarding card for a new user;
 *   older: the home page is the basket builder → location page → "השוואת חנויות".
 *
 *   npx playwright test --config scripts/taps.config.ts            (TAPS_WEB=http://localhost:3200 for another build;
 *                                                                   TAPS_API=<url> to use a running API instead of its own demo API)
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const results: Array<{ journey: string; ui: string; taps: number; prompt: boolean }> = [];

async function phone(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'he-IL', geolocation: TLV, permissions: ['geolocation'] });
  await context.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 204, body: '' }));
  await context.addInitScript(() => {
    const w = window as unknown as { __taps: number };
    w.__taps = Number(sessionStorage.getItem('__taps') ?? 0);
    addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return;
      w.__taps++;
      sessionStorage.setItem('__taps', String(w.__taps)); // survives full page loads within the journey
    }, true);
  });
  return { context, page: await context.newPage() };
}
const taps = (page: Page) => page.evaluate(() => (window as unknown as { __taps: number }).__taps);
const resetTaps = (page: Page) => page.evaluate(() => {
  (window as unknown as { __taps: number }).__taps = 0;
  sessionStorage.setItem('__taps', '0');
});
const resultsShown = (page: Page) => expect(page.locator('[data-testid=option-card]').first()).toBeVisible({ timeout: 30_000 });

/** new user → first results by the fewest taps the UI allows; returns the UI generation found */
async function newUserToResults(page: Page): Promise<string> {
  await page.goto('/');
  const onboarding = page.getByTestId('onboarding');
  const basketSearch = page.getByLabel('חיפוש מוצר');
  await expect(onboarding.or(basketSearch)).toBeVisible();
  if (await onboarding.isVisible()) {
    await expect(page.getByTestId('onboarding-basket')).toBeVisible(); // the sample basket is in
    await page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    await resultsShown(page);
    return 'v0.7';
  }
  // older UI: build a basket (one product, the least a comparison needs), then the location page, then compare
  await basketSearch.click();
  await page.keyboard.type('חלב');
  const add = page.locator('ul.list li', { hasText: 'חלב' }).getByRole('button', { name: 'הוספה' }).first();
  await add.click();
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await resultsShown(page);
  return 'v0.6';
}

test('journey taps', async ({ browser }) => {
  const { context, page } = await phone(browser);
  const ui = await newUserToResults(page);
  results.push({ journey: 'new user → first results (device location)', ui, taps: await taps(page), prompt: true });

  // returning user: the app opened again in the same browser
  const again = await context.newPage();
  await again.goto('/');
  await resetTaps(again);
  if (!(await again.locator('[data-testid=option-card]').first().isVisible().catch(() => false))) {
    // older UI: the home page is the basket; the results are one tab away
    const toResults = again.getByRole('link', { name: 'תוצאות' });
    if (await toResults.isVisible().catch(() => false)) await toResults.click();
  }
  await resultsShown(again);
  results.push({ journey: 'returning user → results', ui, taps: await taps(again), prompt: false });
  await context.close();

  // v0.7 also offers the address path: tap the field, type, tap "חיפוש"
  if (ui === 'v0.7') {
    const b = await phone(browser);
    await b.context.route('**/v1/geocode**', (r) => r.fulfill({ json: { items: [{ label: 'דיזנגוף 50, תל אביב-יפו', location: { lat: 32.0776, lng: 34.7744 } }] } }));
    await b.page.goto('/');
    await expect(b.page.getByTestId('onboarding-basket')).toBeVisible();
    await b.page.getByLabel('כתובת או עיר').click();
    await b.page.keyboard.type('דיזנגוף 50');
    await b.page.getByRole('button', { name: 'חיפוש', exact: true }).click();
    await resultsShown(b.page);
    results.push({ journey: 'new user → first results (address)', ui, taps: await taps(b.page), prompt: false });
    await b.context.close();
  }

  console.log('\n| Journey | UI | Taps |\n|---|---|---|');
  for (const r of results) console.log(`| ${r.journey} | ${r.ui} | ${r.taps}${r.prompt ? ' (+1 browser location prompt)' : ''} |`);
  if (ui === 'v0.7') {
    // acceptance (Phase 7): returning user 0 taps, new user ≤ 3
    expect(results.find((r) => r.journey.startsWith('returning'))!.taps).toBe(0);
    for (const r of results.filter((x) => x.journey.startsWith('new user'))) expect(r.taps).toBeLessThanOrEqual(3);
  }
});
