import { expect, test, type Page } from '@playwright/test';

/**
 * OPTIONAL end-to-end check against a stack running with PRICE_PROVIDER=priceil (real PriceIL data):
 *   run.bat with PRICE_PROVIDER=priceil, then:  PRICEIL_UI=1 pnpm test:e2e priceil-live
 * It is skipped by default (it needs the network and a synced store list).
 */
const PETAH_TIKVA = { latitude: 32.0889, longitude: 34.8864 };
const SHOT = process.env.PRICEIL_UI_SHOT;

async function addProduct(page: Page, query: string, nameFragment: string) {
  await page.getByLabel('חיפוש מוצר').fill(query);
  const row = page.locator('ul.list li', { hasText: nameFragment }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
  await expect(row).toBeVisible({ timeout: 40_000 });
  await row.getByRole('button', { name: 'הוספה' }).click();
}

test.skip(process.env.PRICEIL_UI !== '1', 'set PRICEIL_UI=1 with the app running on PRICE_PROVIDER=priceil');

test('real PriceIL data: search, basket, location, compare, store detail; no promo/club data is shown as calculated', async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ geolocation: PETAH_TIKVA, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));

  await page.goto('/');
  await addProduct(page, 'ביצים L', 'ביצים L');
  await addProduct(page, 'לחם אחיד פרוס', 'לחם אחיד פרוס');
  await addProduct(page, 'קפה נמס עלית', 'קפה נמס 200 גרם עלית');
  await expect(page.getByRole('heading', { name: 'הסל שלי (3)' })).toBeVisible();

  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await expect(page.getByTestId('no-clubs-note')).toBeVisible(); // no club list: explained, not faked
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: /השוואת חנויות/ }).click();

  await expect(page).toHaveURL(/\/results/, { timeout: 120_000 });
  await expect(page.getByTestId('no-promos-note')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('no-promos-note')).toContainText('אינם כוללים מבצעים');
  const cards = page.getByTestId('option-card');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeGreaterThan(0);
  await expect(page.locator('.badge.ok', { hasText: 'חיסכון' })).toHaveCount(0); // no promo savings
  await expect(page.locator('.badge.club')).toHaveCount(0);
  if (SHOT) await page.screenshot({ path: `${SHOT}-results.png`, fullPage: true });

  await cards.first().getByRole('link', { name: /פירוט מוצר-מוצר/ }).click();
  await expect(page.getByTestId('item-row').first()).toBeVisible();
  if (SHOT) await page.screenshot({ path: `${SHOT}-store.png`, fullPage: true });
});
