import { expect, test, type Browser, type Page } from '@playwright/test';

const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/**
 * Stores with no known location (a separate, price-only list) and the borrowed-price ratio, whose range comes from the server's
 * configuration (GET /v1/settings), never from the web code.
 */
async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}
async function toLocation(page: Page) {
  await page.goto('/');
  await page.getByLabel('חיפוש מוצר').fill('חלב');
  const row = page.locator('ul.list li', { hasText: 'חלב טרי 3%' }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'הוספה' }).click();
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
}

test('the ratio slider takes its range and default from the server, and both settings are sent with the comparison', async ({ browser }) => {
  const { context, page, errors } = await geoPage(browser);
  // a configuration different from the built-in defaults: the UI must follow it
  await page.route('**/v1/settings', (r) => r.fulfill({ json: { borrowedPriceRatio: { default: 4, min: 2, max: 6 }, unlocatedStores: { maxPerComparison: 2 } } }));
  let sent: any = null;
  await page.route('**/v1/baskets/compare', async (route) => {
    sent = route.request().postDataJSON();
    await route.continue();
  });
  await toLocation(page);
  const slider = page.getByTestId('ratio-slider');
  await expect(slider).toHaveAttribute('min', '2');
  await expect(slider).toHaveAttribute('max', '6');
  await expect(slider).toHaveValue('4');
  await expect(page.getByTestId('ratio-card')).toContainText('(ברירת המחדל)');
  await expect(page.getByText('עד 2 סניפים בכל השוואה', { exact: false })).toBeVisible();

  await slider.fill('5');
  await expect(page.getByTestId('ratio-value')).toHaveText('פי 5');
  await page.getByTestId('include-unlocated').check();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await expect(page.getByTestId('option-card').first()).toBeVisible();
  expect(sent.preferences).toMatchObject({ includeUnlocated: true, borrowedPriceRatio: 5 });
  await expect(page.getByTestId('unlocated-section')).toBeVisible(); // asked for: the section explains even when it is empty
  expect(errors).toEqual([]);
  await context.close();
});

test('back to the default: the ratio is no longer sent (the server default applies)', async ({ browser }) => {
  const { context, page } = await geoPage(browser);
  let sent: any = null;
  await page.route('**/v1/baskets/compare', async (route) => {
    sent = route.request().postDataJSON();
    await route.continue();
  });
  await toLocation(page);
  await page.getByTestId('ratio-slider').fill('7');
  await page.getByRole('button', { name: /חזרה לברירת המחדל/ }).click();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await expect(page.getByTestId('option-card').first()).toBeVisible();
  expect(sent.preferences).not.toHaveProperty('borrowedPriceRatio');
  expect(sent.preferences.includeUnlocated).toBe(false);
  await expect(page.getByTestId('unlocated-section')).toHaveCount(0); // not asked for: no section
  await context.close();
});

test('stores with no known location: a separate list, clearly labelled, no distance, not on the map; detail page works', async ({ browser }) => {
  const { context, page, errors } = await geoPage(browser);
  // move the last real option into unlocatedOptions, the way the server returns a store with no location
  await page.route('**/v1/baskets/compare', async (route) => {
    const real = await route.fetch();
    const b = await real.json();
    const o = b.options.filter((x: any) => x.complete).pop();
    b.options = b.options.filter((x: any) => x !== o);
    b.unlocatedOptions = [{ ...o, rank: 1, distanceKm: null, store: { ...o.store, address: '', city: '', location: null, locationPrecision: 'unknown' }, explanation: 'מיקום הסניף לא ידוע', relative: { totalDiff: 0, sameItemsOnly: false, distanceDiffKm: null }, comparisonLine: 'באותו מחיר כמו ההמלצה הראשית · מרחק לא ידוע' }];
    b.meta.unlocatedStores = { requested: true, candidates: 1, checked: 1, complete: 1 };
    await route.fulfill({ response: real, json: b });
  });
  await toLocation(page);
  await page.getByTestId('include-unlocated').check();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  const card = page.getByTestId('unlocated-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('מיקום לא ידוע · אין נתוני מרחק');
  await expect(card).toContainText('כתובת לא ידועה');
  await expect(card).not.toContainText('ק״מ');
  const mainCards = await page.getByTestId('option-card').count();
  // the main options (full baskets filled, partial ones hollow) + the user's own position, nothing for the unlocated store
  await expect(page.locator('.leaflet-marker-icon')).toHaveCount(mainCards + (await page.getByTestId('partial-card').count()) + 1);
  await card.getByRole('link', { name: 'פירוט מוצר-מוצר' }).click();
  await expect(page).toHaveURL(/\/store\/u0$/);
  await expect(page.getByTestId('unknown-location')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});
