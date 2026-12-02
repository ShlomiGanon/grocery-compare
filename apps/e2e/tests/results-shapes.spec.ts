import { expect, test, type Browser, type Page } from '@playwright/test';

const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/**
 * Regression tests for the results page: whatever shape the compare response (or a result saved by an OLDER version of the app in
 * localStorage) has, the page must render something sensible or a Hebrew error with a retry button; it must never crash.
 */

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

/** a result exactly as an OLDER API version produced it (no notFoundNearby / fullBasket / sourceCalls, options with `missing`) */
const STALE_RESULT = {
  options: [
    {
      rank: 1,
      store: { id: 's1', chainId: 'c', chainName: 'רשת ישנה', name: 'סניף', address: 'רחוב 1', city: 'עיר', location: { lat: 32.08, lng: 34.78 } },
      distanceKm: 1.2,
      items: [{ productId: 'p1', nameHe: 'חלב', qty: 1, unitPrice: 6, regularTotal: 6, finalTotal: 6, appliedPromos: [], priceUpdatedAt: '2026-06-10T10:00:00.000Z', isStale: false, substituteFor: null }],
      missing: [],
      appliedPromos: [],
      subtotal: 6,
      savings: 0,
      clubSavings: 0,
      finalTotal: 6,
      score: 9,
      scoreBreakdown: { finalTotal: 6, distanceCost: 3, missingPenalty: 0, roundTripKm: 2.4, costPerKm: 1.5, effectiveDistanceWeight: 1 },
      staleItemCount: 0,
      optimal: true,
      explanation: 'הבחירה המשתלמת ביותר',
    },
  ],
  meta: { generatedAt: '2026-06-10T10:00:00.000Z', currency: 'ILS', vatIncluded: true, candidateStores: 3, evaluatedStores: 1, noStoresInRange: false, staleAfterHours: 48, failedChains: [], unknownProductIds: [] },
};

async function seedState(page: Page, last: unknown) {
  await page.addInitScript((l) => {
    localStorage.setItem('gc_state_v1', JSON.stringify({ basket: [{ productId: 'p1', nameHe: 'חלב', qty: 1 }], location: { lat: 32.0809, lng: 34.7806, label: 'המיקום הנוכחי שלי' }, radiusKm: 5, clubs: [], distanceWeight: 0.5, last: l }));
  }, last);
}

test.describe('results page never crashes on an unexpected result', () => {
  test('a result saved by an older version of the app (no notFoundNearby / fullBasket): discarded, never rendered; a fresh comparison runs by itself', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await seedState(page, STALE_RESULT);
    const compare = page.waitForRequest((r) => /\/v1\/(baskets\/compare|compare\/stream)/.test(r.url()));
    await page.goto('/');
    await compare; // the saved location and basket are there: home compares again with no tap (Phase 7)
    await expect(page.getByTestId('results')).toBeVisible();
    await expect(page.getByTestId('result-mismatch')).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a stale saved result with the comparison failing: a Hebrew error with a retry button; retrying shows real results', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await toResults(page); // builds a real basket + location in the app state
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    // replace the saved result with a stale one, as if the app had been upgraded; the fresh comparison fails once
    await page.evaluate((l) => {
      const s = JSON.parse(localStorage.getItem('gc_state_v1')!);
      s.last = l;
      localStorage.setItem('gc_state_v1', JSON.stringify(s));
    }, STALE_RESULT);
    let fail = true;
    await page.route(/\/v1\/(baskets\/compare|compare\/stream)/, (r) => (fail ? ((fail = false), r.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } })) : r.continue()));
    await page.reload();
    await expect(page.getByRole('button', { name: 'נסו שוב' }).first()).toBeVisible();
    await expect(page.getByTestId('option-card')).toHaveCount(0); // the stale result is never rendered
    await page.getByRole('button', { name: 'נסו שוב' }).first().click();
    await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('result-mismatch')).toHaveCount(0);
    expect(errors.filter((e) => !/500/.test(e))).toEqual([]);
    await context.close();
  });

  test('a saved result is shown again with no re-check only while it is byte for byte the one that was checked; a damaged one is checked and dropped (Phase 9)', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await toResults(page);
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gc_state_v1')!));
    expect(saved.lastFingerprint).toMatch(/^[0-9a-z]+\.[0-9a-z]+$/);
    // untouched: shown at once, and (recent) not compared again
    let compares = 0;
    page.on('request', (r) => /\/v1\/(baskets\/compare|compare\/stream)/.test(r.url()) && compares++);
    await page.reload();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    await page.waitForTimeout(600);
    expect(compares).toBe(0);
    // damaged after it was saved (same version, same fingerprint field): checked in full, fails the schema, never rendered
    await page.route(/\/v1\/(baskets\/compare|compare\/stream)/, (r) => r.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } }));
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('gc_state_v1')!);
      s.last.options = 'damaged';
      localStorage.setItem('gc_state_v1', JSON.stringify(s));
    });
    await page.reload();
    await expect(page.getByTestId('result-mismatch')).toBeVisible();
    await expect(page.getByTestId('option-card')).toHaveCount(0);
    expect(errors.filter((e) => !/500/.test(e))).toEqual([]);
    await context.close();
  });

  test('a malformed compare response (meta fields missing) shows the mismatch error and retry, and is logged in English', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    const logs: string[] = [];
    page.on('console', (m) => logs.push(m.text()));
    await page.route('**/v1/baskets/compare', async (route) => {
      const real = await route.fetch();
      const body = await real.json();
      delete body.meta.notFoundNearby;
      delete body.meta.fullBasket;
      body.options = 'not an array';
      await route.fulfill({ response: real, json: body });
    });
    await toResults(page);
    await expect(page.getByTestId('result-mismatch')).toBeVisible();
    await expect(page.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    expect(errors).toEqual([]);
    const mismatch = logs.find((l) => /compare response does not match the expected schema/.test(l));
    expect(mismatch).toBeTruthy();
    expect(mismatch).not.toMatch(/[֐-׿]/); // English only
    await context.close();
  });

  test('a non-JSON / empty body is an error, not a crash', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }));
    await toResults(page);
    await expect(page.getByTestId('result-mismatch')).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});

test.describe('results page renders every valid response shape', () => {
  const patch = (fn: (body: any) => void) => async (route: any) => {
    const real = await route.fetch();
    const body = await real.json();
    fn(body);
    await route.fulfill({ response: real, json: body });
  };

  test('normal result', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await toResults(page);
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    await expect(page.getByTestId('result-mismatch')).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('no store carries the whole basket (no options, blockers)', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', patch((b) => {
      b.options = [];
      b.meta.evaluatedStores = 0;
      b.meta.fullBasket = { candidateStores: 4, checkedStores: 4, completeStores: 0, excludedIncomplete: 4, blockers: [{ productId: 'x', nameHe: 'חלב טרי 3%', missingInStores: 4, checkedStores: 4 }] };
    }));
    await toResults(page);
    await expect(page.getByTestId('no-full-basket')).toBeVisible();
    await expect(page.getByTestId('blocker')).toContainText('חסר ב-4 מתוך 4');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('items not found nearby', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', patch((b) => {
      b.meta.notFoundNearby = [{ productId: 'x', nameHe: 'חדקרן' }];
    }));
    await toResults(page);
    await expect(page.getByTestId('not-found-nearby')).toContainText('חדקרן');
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  test('everything not found nearby: no options and the explanation card', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', patch((b) => {
      b.options = [];
      b.meta.evaluatedStores = 0;
      b.meta.notFoundNearby = [{ productId: 'x', nameHe: 'חלב טרי 3%' }, { productId: 'y', nameHe: 'יוגורט טבעי' }];
      b.meta.fullBasket = { candidateStores: 4, checkedStores: 0, completeStores: 0, excludedIncomplete: 0, blockers: [] }; // what the server sends when nothing in range sells any item
    }));
    await toResults(page);
    await expect(page.getByTestId('nothing-found')).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  test('provider failure (HTTP 500 error envelope): an error with retry, then a retry succeeds', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    let fail = true;
    await page.route('**/v1/baskets/compare', (route) => (fail ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Internal server error' } }) }) : route.continue()));
    await toResults(page);
    await expect(page.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await expect(page.getByTestId('result-mismatch')).toHaveCount(0); // a server error is not a schema mismatch
    fail = false;
    await page.getByRole('button', { name: 'נסו שוב' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 20_000 });
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a repeated (cache-hit) response renders the same', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await toResults(page);
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    const first = await page.getByTestId('option-card').count();
    await page.getByRole('button', { name: 'רענון' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(await page.getByTestId('option-card').count()).toBe(first);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('stores still loading: the loading card, not a crash', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    await page.route('**/v1/baskets/compare', patch((b) => {
      b.options = [];
      b.meta.candidateStores = 0;
      b.meta.noStoresInRange = false;
      b.meta.storesLoading = true;
    }));
    await toResults(page);
    await expect(page.getByTestId('stores-loading')).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});
