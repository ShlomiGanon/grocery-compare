import { expect, test, type Browser, type Page } from '@playwright/test';

const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// keep the map deterministic/offline: never hit real tile servers
async function stubTiles(page: Page) {
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
}
test.beforeEach(async ({ page }) => stubTiles(page));

async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await stubTiles(page);
  return { context, page };
}

async function addProduct(page: Page, query: string, nameFragment: string) {
  await page.getByLabel('חיפוש מוצר').fill(query);
  const row = page
    .locator('ul.list li', { hasText: nameFragment })
    .filter({ has: page.getByRole('button', { name: 'הוספה' }) })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'הוספה' }).click();
}
const basketCard = (page: Page) => page.locator('.card', { has: page.getByRole('heading', { name: /הסל שלי/ }) });
const basketRow = (page: Page, name: string) => basketCard(page).locator('li', { hasText: name });

async function buildBasket(page: Page) {
  await page.goto('/basket');
  await expect(page.getByRole('heading', { name: 'בנו את הסל' })).toBeVisible();
  await addProduct(page, 'חלב', 'חלב טרי 3%');
  await addProduct(page, 'יוגורט', 'יוגורט טבעי');
  await addProduct(page, 'עגבניות', 'עגבניות');
  await expect(page.getByRole('heading', { name: 'הסל שלי (3)' })).toBeVisible();
}

async function goToLocation(page: Page) {
  await page.getByRole('link', { name: 'העדפות' }).click();
  await expect(page).toHaveURL(/\/location/);
}

async function mockGeocode(page: Page, lat: number, lng: number, label: string) {
  let nominatimHits = 0;
  await page.route(/nominatim/, (r) => {
    nominatimHits++;
    return r.abort();
  });
  await page.route('**/v1/geocode**', (r) => r.fulfill({ json: { items: [{ label, location: { lat, lng } }] } }));
  return () => nominatimHits;
}

async function pickAddress(page: Page, typed: string, label: string) {
  await page.getByPlaceholder('או הזינו כתובת / עיר').fill(typed);
  await page.getByRole('button', { name: 'חיפוש', exact: true }).click();
  // a single match is taken at once (no list to pick from)
  await expect(page.getByText(`מיקום נבחר: ${label}`)).toBeVisible();
}

test.describe('basket builder', () => {
  test('search, add, change quantity (kg step for weighted), remove', async ({ page }) => {
    await buildBasket(page);

    const milk = basketRow(page, 'חלב טרי 3%');
    await milk.getByRole('button', { name: 'הוסף' }).click();
    // the quantity carries the word "כמות" for a screen reader (Phase 8)
    await expect(milk.locator('.num')).toHaveText('כמות 2');
    await milk.getByRole('button', { name: 'הפחת' }).click();
    await expect(milk.locator('.num')).toHaveText('כמות 1');

    const tomatoes = basketRow(page, 'עגבניות');
    await expect(tomatoes.locator('.badge', { hasText: 'ק״ג' })).toBeVisible();
    await tomatoes.getByRole('button', { name: 'הוסף' }).click();
    await expect(tomatoes.locator('.num')).toHaveText('כמות 1.5');

    await basketRow(page, 'יוגורט טבעי').getByRole('button', { name: 'הסר' }).click();
    await expect(page.getByRole('heading', { name: 'הסל שלי (2)' })).toBeVisible();
    await expect(basketRow(page, 'יוגורט טבעי')).toHaveCount(0);
  });

  test('search by barcode', async ({ page }) => {
    await page.goto('/basket');
    await page.getByLabel('חיפוש מוצר').fill('7290000100011');
    await expect(page.locator('ul.list li', { hasText: 'חלב טרי 3%' })).toBeVisible();
  });
});

test.describe('compare flow', () => {
  test('geolocation → club → compare → ranked single-store results + map → store detail', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await buildBasket(page);
    await goToLocation(page);

    await page.getByRole('button', { name: /השתמש במיקום שלי/ }).click();
    await expect(page.getByText('מיקום נבחר: המיקום הנוכחי שלי')).toBeVisible();

    const club = page.getByLabel(/מועדון שופרסל/);
    await club.check();
    await expect(club).toBeChecked();

    await page.getByRole('button', { name: 'השוואת חנויות' }).click();
    await expect(page).toHaveURL(/:\d+\/(\?.*)?$/);

    const cards = page.getByTestId('option-card');
    await expect(cards.first()).toBeVisible();
    const n = await cards.count();
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(5);
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      await expect(c.locator('.rank')).toHaveText(`מקום ${i + 1}`); // "מקום" is screen-reader text (Phase 8)
      await expect(c.getByRole('heading', { level: 3 })).toBeVisible(); // the store's name is its heading (Phase 8)
      await expect(c.getByRole('link', { name: 'פירוט מוצר-מוצר' })).toHaveCount(1);
      await expect(c).not.toContainText('פיצול');
    }
    await expect(page.getByTestId('results-map')).toBeVisible();
    // user pin + one filled pin per full basket + one hollow grey pin per store with missing items (never a recommendation)
    const partialCards = await page.getByTestId('partial-card').count();
    await expect(page.locator('.leaflet-marker-icon')).toHaveCount(n + partialCards + 1);
    await expect(page.locator('.leaflet-marker-icon .pin.partial')).toHaveCount(partialCards);

    await cards.first().locator('summary', { hasText: 'פירוט הציון' }).click();
    await expect(cards.first().getByText('עלות נסיעה')).toBeVisible();

    await cards.first().getByRole('link', { name: 'פירוט מוצר-מוצר' }).click();
    await expect(page).toHaveURL(/\/store\/0$/);
    await expect(page.getByRole('heading', { name: 'פירוט פריטים' })).toBeVisible();
    const rows = page.getByTestId('item-row');
    expect(await rows.count()).toBeGreaterThan(0);
    await expect(rows.first()).toContainText('×');
    await expect(rows.first()).toContainText('עודכן');
    await expect(page.getByText('סה״כ לתשלום').first()).toBeVisible();
    await context.close();
  });

  test('promos and savings are shown on the store detail', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.goto('/basket');
    // small dairy items trigger the "3 for X" mix-and-match promos (and 25% yogurt) in the mock data
    await addProduct(page, 'קוטג', "קוטג'");
    await addProduct(page, 'יוגורט', 'יוגורט טבעי');
    await addProduct(page, 'שמנת', 'שמנת מתוקה');
    await goToLocation(page);
    await page.getByRole('button', { name: /השתמש במיקום שלי/ }).click();
    await expect(page.getByText('מיקום נבחר')).toBeVisible();
    await page.getByLabel('רדיוס חיפוש בק״מ').fill('30');
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();

    const cards = page.getByTestId('option-card');
    await expect(cards.first()).toBeVisible();
    const withSavings = cards.filter({ has: page.locator('.badge.ok') });
    await expect(withSavings.first()).toBeVisible();
    await withSavings.first().getByRole('link', { name: 'פירוט מוצר-מוצר' }).click();
    await expect(page.getByRole('heading', { name: 'מבצעים שהופעלו' })).toBeVisible();
    await expect(page.getByText('חיסכון מבצעים')).toBeVisible();
    await context.close();
  });

  test('manual address (geocode mocked, Nominatim never hit)', async ({ page }) => {
    const nominatim = await mockGeocode(page, 32.0809, 34.7806, 'דיזנגוף 100, תל אביב-יפו');
    await buildBasket(page);
    await goToLocation(page);
    await pickAddress(page, 'דיזנגוף 100 תל אביב', 'דיזנגוף 100, תל אביב-יפו');
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(nominatim()).toBe(0);
  });

  test('empty state when no store is in range', async ({ page }) => {
    await mockGeocode(page, 33.5, 33.0, 'אמצע הים');
    await buildBasket(page);
    await goToLocation(page);
    await pickAddress(page, 'אמצע הים', 'אמצע הים');
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();

    // the e2e API runs the MOCK provider: it must say so (demo data in a few cities), not claim there are simply no stores
    await expect(page.getByTestId('no-stores-demo')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'אין נתוני דמו באזור שבחרתם' })).toBeVisible();
    await expect(page.getByTestId('demo-banner')).toBeVisible();
    await expect(page.getByTestId('option-card')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /שינוי מיקום/ })).toBeVisible();
  });

  test('error state when the compare request fails, then retry works', async ({ page }) => {
    await mockGeocode(page, 32.0809, 34.7806, 'תל אביב');
    await buildBasket(page);
    await goToLocation(page);
    await pickAddress(page, 'תל אביב', 'תל אביב');

    let fail = true;
    await page.route('**/v1/baskets/compare', (r) => (fail ? r.abort() : r.continue()));
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();

    const err = page.locator('.notice.err');
    await expect(err).toBeVisible();
    await expect(err.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await expect(page.getByTestId('option-card')).toHaveCount(0);

    fail = false;
    await err.getByRole('button', { name: 'נסו שוב' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
  });
});
