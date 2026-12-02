import { expect, test, type Browser, type Page } from '@playwright/test';

const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function stubTiles(page: Page) {
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
}
async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await stubTiles(page);
  return { context, page };
}
async function addProduct(page: Page, query: string, nameFragment: string) {
  await page.getByLabel('חיפוש מוצר').fill(query);
  const row = page.locator('ul.list li', { hasText: nameFragment }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'הוספה' }).click();
}
async function toResults(page: Page) {
  await page.goto('/basket');
  await addProduct(page, 'חלב', 'חלב טרי 3%');
  await addProduct(page, 'יוגורט', 'יוגורט טבעי');
  await page.getByRole('link', { name: 'העדפות' }).click();
  await page.getByRole('button', { name: /השתמש במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
}

test.describe('compare states', () => {
  test('first-time store loading: a clear "loading store data" message, never "no stores in range"', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      await route.fulfill({ response: real, json: { ...body, options: [], meta: { ...body.meta, candidateStores: 0, evaluatedStores: 0, noStoresInRange: false, storesLoading: true } } });
    });
    await toResults(page);
    await expect(page.getByTestId('stores-loading')).toBeVisible();
    await expect(page.getByText('טוענים נתוני חנויות…')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'לא נמצאו חנויות בטווח' })).toHaveCount(0);
    await context.close();
  });

  test('items found nowhere nearby: warned on the results page and flagged in the basket', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    let productId = '';
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      productId = JSON.parse(route.request().postData() ?? '{}').items[0].productId;
      await route.fulfill({ response: real, json: { ...body, meta: { ...body.meta, notFoundNearby: [{ productId, nameHe: 'חלב טרי 3%' }] } } });
    });
    await toResults(page);
    await expect(page.getByTestId('not-found-nearby')).toContainText('חלב טרי 3%');
    await page.goto('/basket');
    await expect(page.getByTestId('not-found-badge')).toHaveCount(1);
    await context.close();
  });

  test('a slow cold comparison shows a progress state with elapsed time', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      await new Promise((r) => setTimeout(r, 5000));
      await route.continue();
    });
    await toResults(page);
    await expect(page.getByTestId('progress')).toBeVisible();
    await expect(page.getByTestId('progress')).toContainText('שנ׳', { timeout: 8000 });
    await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 20_000 });
    await context.close();
  });

  test('no store carries the whole basket: no options, the blocking items with counts, a suggestion, never a second store', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      const fullBasket = { candidateStores: 9, checkedStores: 5, completeStores: 0, excludedIncomplete: 5, blockers: [{ productId: 'prd_x', nameHe: 'חלב טרי 3%', missingInStores: 3, checkedStores: 5 }, { productId: 'prd_y', nameHe: 'יוגורט טבעי', missingInStores: 2, checkedStores: 5 }] };
      await route.fulfill({ response: real, json: { ...body, options: [], meta: { ...body.meta, evaluatedStores: 0, fullBasket } } });
    });
    await toResults(page);
    await expect(page.getByTestId('no-full-basket')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'אין חנות בטווח שיש בה את כל הסל' })).toBeVisible();
    const blockers = page.getByTestId('blocker');
    await expect(blockers).toHaveCount(2);
    await expect(blockers.first()).toContainText('חלב טרי 3%');
    await expect(blockers.first()).toContainText('חסר ב-3 מתוך 5');
    await expect(page.getByTestId('no-full-basket')).toContainText('להגדיל את הרדיוס');
    await expect(page.getByTestId('no-full-basket')).not.toContainText('חנות נוספת');
    await expect(page.getByTestId('no-full-basket')).not.toContainText('שתי חנויות');
    await expect(page.getByTestId('option-card')).toHaveCount(0);
    await context.close();
  });

  test('city-level stores show the city and "מיקום משוער", never a precise distance', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      body.options[0].store.locationPrecision = 'city';
      await route.fulfill({ response: real, json: body });
    });
    await toResults(page);
    const card = page.getByTestId('option-card').first();
    await expect(card.getByTestId('approx-location')).toHaveText('מיקום משוער');
    await expect(card.getByTestId('store-where')).not.toContainText('ק"מ');
    await expect(card.getByTestId('store-where')).not.toContainText('ק״מ');
    await context.close();
  });

  test('Ashkelon with the mock provider (no demo stores there): the demo-mode message with the covered cities and the nearest store, not a bare "no stores"', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/geocode**', (r) => r.fulfill({ json: { items: [{ label: 'אשקלון, נפת אשקלון, מחוז הדרום, ישראל', location: { lat: 31.665, lng: 34.565 } }] } }));
    await page.goto('/basket');
    await addProduct(page, 'חלב', 'חלב טרי 3%');
    await page.getByRole('link', { name: 'העדפות' }).click();
    await page.getByPlaceholder('או הזינו כתובת / עיר').fill('אשקלון');
    await page.getByRole('button', { name: 'חיפוש', exact: true }).click(); // a single match is taken at once
    await expect(page.getByText(/מיקום נבחר: אשקלון/)).toBeVisible();
    await page.getByRole('button', { name: 'השוואת חנויות' }).click();
    const card = page.getByTestId('no-stores-demo');
    await expect(card).toBeVisible();
    await expect(card).toContainText('נתוני דמו');
    await expect(card).toContainText('תל אביב');
    await expect(card).toContainText('החנות הקרובה ביותר');
    await expect(page.getByText('לא נמצאו חנויות בטווח')).toHaveCount(0);
    await context.close();
  });

  test('a real source with no store in the radius: the radius, the nearest store and a suggestion', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const b = await real.json();
      await route.fulfill({ response: real, json: { ...b, options: [], meta: { ...b.meta, provider: 'priceil', candidateStores: 0, noStoresInRange: true, notFoundNearby: [], fullBasket: { candidateStores: 0, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] }, coverage: { totalStores: 1700, nearestStoreKm: 7.4, nearestStoreCity: 'אשדוד', cities: ['אשדוד'] } } } });
    });
    await toResults(page);
    const card = page.getByTestId('no-stores-real');
    await expect(card).toBeVisible();
    await expect(card).toContainText('עד 5 ק״מ');
    await expect(card).toContainText('אשדוד');
    await expect(card).toContainText('7.4');
    await expect(card).toContainText('להגדיל את רדיוס');
    await expect(page.getByTestId('demo-banner')).toHaveCount(0);
    await context.close();
  });

  test('a real source whose store list is empty says so (data not loaded), not "no stores around you"', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const b = await real.json();
      await route.fulfill({ response: real, json: { ...b, options: [], meta: { ...b.meta, provider: 'priceil', candidateStores: 0, noStoresInRange: true, notFoundNearby: [], fullBasket: { candidateStores: 0, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] }, coverage: { totalStores: 0, nearestStoreKm: null, nearestStoreCity: null, cities: [] } } } });
    });
    await toResults(page);
    await expect(page.getByTestId('no-stores-data')).toBeVisible();
    await expect(page.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await context.close();
  });

  test('mock provider: precise distances and no approximate-location badge', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await toResults(page);
    const card = page.getByTestId('option-card').first();
    await expect(card).toBeVisible();
    await expect(card.getByTestId('approx-location')).toHaveCount(0);
    await expect(card.getByTestId('store-where')).toContainText('ק');
    await context.close();
  });
});
