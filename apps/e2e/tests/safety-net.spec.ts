import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Time budget and error handling in the browser: partial results render at once with a banner, a missing answer ends in a
 * Hebrew timeout message (never an endless spinner), and every error is shown in Hebrew, never in the server's English.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ENGLISH = /[A-Za-z]{4,}/;

async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}
async function addProduct(page: Page, query: string, nameFragment: string) {
  await page.getByLabel('חיפוש מוצר').fill(query);
  const row = page.locator('ul.list li', { hasText: nameFragment }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
  await row.getByRole('button', { name: 'הוספה' }).click();
}
async function toResults(page: Page) {
  await page.goto('/');
  await addProduct(page, 'חלב', 'חלב טרי 3%');
  await addProduct(page, 'יוגורט', 'יוגורט טבעי');
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
}

test.describe('safety net: time budget, partial results, Hebrew errors', () => {
  test('partial results render immediately with a banner, and its refresh button runs the comparison again', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    let partial = true;
    let calls = 0;
    await page.route('**/v1/baskets/compare', async (route) => {
      calls++;
      const real = await route.fetch();
      const body = await real.json();
      await route.fulfill({ response: real, json: partial ? { ...body, partial: true, pending: ['a', 'b'] } : body });
    });
    await toResults(page);
    await expect(page.getByTestId('partial-banner')).toContainText('2 חנויות');
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    partial = false;
    await page.getByTestId('partial-banner').getByRole('button', { name: 'רענון התוצאות' }).click();
    await expect(page.getByTestId('partial-banner')).toHaveCount(0);
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(calls).toBe(2);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('partial with nothing priced yet: a "still loading" card with retry, never "no store has the whole basket"', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      await route.fulfill({ response: real, json: { ...body, options: [], partial: true, pending: ['a'] } });
    });
    await toResults(page);
    await expect(page.getByTestId('partial-banner')).toContainText('המחירים עדיין בטעינה');
    await expect(page.getByTestId('partial-banner').getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await expect(page.getByTestId('no-full-basket')).toHaveCount(0);
    await context.close();
  });

  test('no answer within the client timeout (server budget + 5 s): a Hebrew timeout message with retry, not an endless spinner', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    // a 1 s server budget gives a 6 s client timeout; the comparison never answers in time
    await page.route('**/v1/settings', async (route) => {
      const real = await route.fetch();
      await route.fulfill({ response: real, json: { ...(await real.json()), compare: { budgetMs: 1000 } } });
    });
    await page.route('**/v1/baskets/compare', async (route) => {
      await new Promise((r) => setTimeout(r, 9000));
      await route.continue().catch(() => undefined);
    });
    const started = Date.now();
    await toResults(page);
    const err = page.getByTestId('compare-error');
    await expect(err).toContainText('השרת לא ענה בזמן', { timeout: 12_000 });
    expect(Date.now() - started).toBeLessThan(12_000);
    await expect(page.getByTestId('progress')).toHaveCount(0);
    await expect(err.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await context.close();
  });

  for (const [code, status, hebrew] of [
    ['PROVIDER_RATE_LIMIT', 503, 'מקור המחירים עמוס כרגע'],
    ['PROVIDER_UNAVAILABLE', 502, 'מקור המחירים אינו זמין כרגע'],
    ['RATE_LIMITED', 429, 'נשלחו יותר מדי בקשות'],
    ['SOMETHING_NEW', 500, 'משהו השתבש'],
  ] as const) {
    test(`error ${code}: shown in Hebrew, never the server's English message`, async ({ browser }) => {
      const { context, page } = await geoPage(browser);
      await page.route('**/v1/baskets/compare', (route) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message: 'English text for developers only' } }) }),
      );
      await toResults(page);
      const err = page.getByTestId('compare-error');
      await expect(err).toContainText(hebrew);
      expect(await err.innerText()).not.toMatch(ENGLISH);
      await context.close();
    });
  }

  test('search, address lookup and account errors are Hebrew too', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/products/search**', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'The price source is unavailable' } }) }));
    await page.goto('/');
    await page.getByLabel('חיפוש מוצר').fill('חלב');
    await expect(page.locator('.notice.err')).toContainText('מקור המחירים אינו זמין כרגע');

    await page.route('**/v1/geocode**', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: { code: 'GEOCODER_UNAVAILABLE', message: 'Address lookup is temporarily unavailable' } }) }));
    await page.goto('/location');
    await page.getByPlaceholder('או הזינו כתובת / עיר').fill('הרצל 1 תל אביב');
    await page.getByRole('button', { name: 'חיפוש', exact: true }).click();
    await expect(page.locator('.notice.err')).toContainText('חיפוש הכתובות אינו זמין כרגע');

    await page.goto('/account');
    await page.getByLabel('אימייל').fill('nobody@example.com');
    await page.getByLabel(/סיסמה/).fill('wrong-password');
    await page.getByRole('button', { name: 'התחברות' }).click();
    const msg = page.locator('.notice.err');
    await expect(msg).toContainText('האימייל או הסיסמה שגויים');
    expect(await msg.innerText()).not.toMatch(ENGLISH);
    await context.close();
  });
});
