import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Loyalty clubs (docs/CLUBS_DATA.md): a toggle only for clubs of chains with club data, the other chains explained, never an empty
 * list; real-data mode (no chain has club data) explained in one sentence; a chosen club that changed nothing is explained.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  return { context, page };
}
async function basketAndLocation(page: Page) {
  await page.goto('/');
  for (const [q, name] of [['חלב', 'חלב טרי 3%'], ['יוגורט', 'יוגורט טבעי']]) {
    await page.getByLabel('חיפוש מוצר').fill(q);
    await page.locator('ul.list li', { hasText: name }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first().getByRole('button', { name: 'הוספה' }).click();
  }
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
}

test.describe('loyalty clubs', () => {
  test('demo data: the demo clubs can be ticked, are labelled as demo data, and chains without club data are listed as such', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.goto('/location');
    await expect(page.getByTestId('clubs-demo-note')).toContainText('נתוני דמו');
    for (const name of [/מועדון שופרסל/, /מועדון ויקטורי/, /מועדון מגה/]) await expect(page.getByLabel(name)).toBeEnabled();
    const without = page.getByTestId('no-club-data-chains');
    await expect(without).toContainText('רמי לוי');
    await expect(without).toContainText('אין נתוני מועדון לרשת זו');
    for (const box of await without.getByRole('checkbox').all()) await expect(box).toBeDisabled();
    await context.close();
  });

  test('real-data mode: no chain has club data, so one sentence says so instead of a list', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/clubs', (r) => r.fulfill({ json: { items: [], demo: false, chains: [{ chainId: '7290027600007', chainName: 'שופרסל', clubData: false }, { chainId: '7290058140886', chainName: 'רמי לוי', clubData: false }] } }));
    await page.goto('/location');
    await expect(page.getByTestId('no-clubs-note')).toHaveText('למקור המחירים הנוכחי אין נתוני מועדון לקוחות לאף רשת, ולכן המחירים מוצגים בלי הנחות מועדון.');
    await expect(page.getByTestId('no-club-data-chains')).toHaveCount(0);
    await expect(page.getByTestId('clubs-demo-note')).toHaveCount(0);
    await context.close();
  });

  test('a club list that cannot be loaded is explained, not shown empty', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/clubs', (r) => r.fulfill({ status: 502, json: { error: { code: 'PROVIDER_UNAVAILABLE', message: 'x' } } }));
    await page.goto('/location');
    await expect(page.getByTestId('clubs-failed')).toContainText('לא ניתן לטעון');
    await context.close();
  });

  test('a ticked club that changes no price is explained on the results page', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await basketAndLocation(page);
    await page.getByLabel(/מועדון שופרסל/).check(); // the demo Shufersal club discounts cleaning products only: not in this basket
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    await expect(page.getByTestId('clubs-no-effect')).toContainText('המועדונים שבחרתם לא שינו את המחירים');
    await context.close();
  });

  test('chosen clubs where no chain in range has club data: the results page says why they had no effect', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await basketAndLocation(page);
    await page.getByLabel(/מועדון שופרסל/).check();
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      await route.fulfill({ response: real, json: { ...body, meta: { ...body.meta, clubs: { demo: false, chains: body.meta.clubs.chains.map((c: any) => ({ ...c, clubData: false })) } } } });
    });
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();
    await expect(page.getByTestId('clubs-no-data')).toContainText('אין נתוני מועדון');
    await expect(page.getByTestId('clubs-no-effect')).toHaveCount(0);
    await context.close();
  });
});
