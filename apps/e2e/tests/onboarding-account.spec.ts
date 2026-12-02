import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

/**
 * Phase 7: home = results. A new user gets one card (device location or address) and a sample basket, and the browser's location
 * prompt fires only on the tap; a returning user sees results with no tap. The location bar names the area and changes in one
 * tap; the last 3 places are kept. Preferences follow the account across sessions; anonymous data survives login.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** a context that counts geolocation requests and trusted taps (window.__geo, window.__taps) */
async function newUser(browser: Browser, opts: { grant?: boolean } = {}) {
  const context = await browser.newContext({ geolocation: TLV, permissions: opts.grant === false ? [] : ['geolocation'], locale: 'he-IL' });
  await context.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  await context.addInitScript(() => {
    const w = window as unknown as { __geo: number; __taps: number };
    w.__geo = 0;
    w.__taps = 0;
    const g = navigator.geolocation;
    const get = g.getCurrentPosition.bind(g);
    const watch = g.watchPosition.bind(g);
    g.getCurrentPosition = (...a: Parameters<Geolocation['getCurrentPosition']>) => {
      w.__geo++;
      return get(...a);
    };
    g.watchPosition = (...a: Parameters<Geolocation['watchPosition']>) => {
      w.__geo++;
      return watch(...a);
    };
    addEventListener('pointerdown', (e) => e.isTrusted && w.__taps++, true);
  });
  const page = await context.newPage();
  return { context, page };
}
const geoCalls = (page: Page) => page.evaluate(() => (window as unknown as { __geo: number }).__geo);
const taps = (page: Page) => page.evaluate(() => (window as unknown as { __taps: number }).__taps);

async function mockGeocode(context: BrowserContext, places: Record<string, { lat: number; lng: number; label: string }>) {
  await context.route('**/v1/geocode**', (r) => {
    const q = new URL(r.request().url()).searchParams.get('q') ?? '';
    const hit = Object.entries(places).find(([k]) => q.includes(k));
    return r.fulfill({ json: { items: hit ? [{ label: hit[1].label, location: { lat: hit[1].lat, lng: hit[1].lng } }] : [] } });
  });
}

test.describe('home = results: onboarding', () => {
  test('a new user: one card, a sample basket, and NO geolocation prompt on load', async ({ browser }) => {
    const { context, page } = await newUser(browser, { grant: false });
    await page.goto('/');
    const card = page.getByTestId('onboarding');
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'השתמש במיקום שלי' })).toBeVisible();
    await expect(card.getByLabel('כתובת או עיר')).toBeVisible();
    await expect(page.getByTestId('onboarding-basket')).toContainText('סל לדוגמה');
    // nothing competes with the card: no ranking control, no refresh, no results
    await expect(page.getByTestId('ranking-mode')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await geoCalls(page)).toBe(0);
    // other pages never ask either
    for (const path of ['/basket', '/location', '/account']) {
      await page.goto(path);
      await page.waitForTimeout(300);
      expect(await geoCalls(page)).toBe(0);
    }
    await context.close();
  });

  test('new user → results in one tap ("השתמש במיקום שלי"); the area is named in the bar; the area is pre-warmed', async ({ browser }) => {
    const { context, page } = await newUser(browser);
    await page.goto('/');
    await expect(page.getByTestId('onboarding-basket')).toBeVisible();
    const prepare = page.waitForRequest((r) => r.url().includes('/v1/areas/prepare') && r.method() === 'POST');
    await page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    expect(await geoCalls(page)).toBe(1);
    const body = (await prepare).postDataJSON();
    expect(body.location).toEqual({ lat: TLV.latitude, lng: TLV.longitude });
    expect(body.productIds.length).toBeGreaterThan(0); // the basket about to be compared is queued first
    await expect(page.getByTestId('results')).toBeVisible();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(await taps(page)).toBe(1);
    await expect(page.getByTestId('onboarding')).toHaveCount(0);
    await expect(page.getByTestId('area-name')).toHaveText('תל אביב-יפו');
    await expect(page.getByTestId('location-bar')).toContainText('5 ק״מ');
    await context.close();
  });

  test('new user → results by address (type, search: 2 taps)', async ({ browser }) => {
    const { context, page } = await newUser(browser, { grant: false });
    await mockGeocode(context, { 'דיזנגוף': { lat: 32.0776, lng: 34.7744, label: 'דיזנגוף 50, תל אביב-יפו' } });
    await page.goto('/');
    await expect(page.getByTestId('onboarding-basket')).toBeVisible();
    await page.getByLabel('כתובת או עיר').fill('דיזנגוף 50');
    await page.getByRole('button', { name: 'חיפוש', exact: true }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(await taps(page)).toBeLessThanOrEqual(3);
    expect(await geoCalls(page)).toBe(0);
    await context.close();
  });

  test('a returning user sees results with 0 taps; a fresh result is not compared again', async ({ browser }) => {
    const { context, page } = await newUser(browser);
    await page.goto('/');
    await page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();

    const again = await context.newPage();
    let compares = 0;
    again.on('request', (r) => /\/v1\/(baskets\/compare|compare\/stream)/.test(r.url()) && compares++);
    await again.goto('/');
    await expect(again.getByTestId('option-card').first()).toBeVisible();
    expect(await taps(again)).toBe(0);
    expect(await geoCalls(again)).toBe(0); // the saved location is used, the device is not asked again
    await again.waitForTimeout(800);
    expect(compares).toBe(0); // saved minutes ago for the same settings: shown as it is
    await context.close();
  });

  test('a returning user with an older result: compared again on open, still without a tap', async ({ browser }) => {
    const { context, page } = await newUser(browser);
    await page.goto('/');
    await page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    // age the saved result by an hour
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('gc_state_v1')!);
      s.last.meta.generatedAt = new Date(Date.now() - 3_600_000).toISOString();
      localStorage.setItem('gc_state_v1', JSON.stringify(s));
    });
    const again = await context.newPage();
    const compare = again.waitForRequest((r) => /\/v1\/(baskets\/compare|compare\/stream)/.test(r.url()));
    await again.goto('/');
    await compare;
    await expect(again.getByTestId('results')).toBeVisible();
    expect(await taps(again)).toBe(0);
    await context.close();
  });
});

test.describe('location bar and recent places', () => {
  test('"שינוי" opens the location sheet in one tap; the last 3 places are kept and one tap switches back', async ({ browser }) => {
    const { context, page } = await newUser(browser);
    await mockGeocode(context, {
      'חיפה': { lat: 32.794, lng: 34.9896, label: 'חיפה' },
      'ירושלים': { lat: 31.7683, lng: 35.2137, label: 'ירושלים' },
      'באר שבע': { lat: 31.253, lng: 34.7915, label: 'באר שבע' },
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    await expect(page.getByTestId('area-name')).toHaveText('תל אביב-יפו');

    for (const city of ['חיפה', 'ירושלים', 'באר שבע']) {
      await page.getByTestId('open-location-sheet').click();
      const sheet = page.getByTestId('location-sheet');
      await expect(sheet).toBeVisible();
      await sheet.getByLabel('כתובת או עיר').fill(city);
      await sheet.getByRole('button', { name: 'חיפוש', exact: true }).click();
      await expect(sheet).toBeHidden(); // a chosen place closes the sheet
      await expect(page.getByTestId('location-bar')).toContainText(city);
    }
    await page.getByTestId('open-location-sheet').click();
    const recent = page.getByTestId('recent-locations').locator('li');
    await expect(recent).toHaveCount(3);
    await expect(recent.first()).toContainText('באר שבע');
    await expect(recent.first().getByRole('button')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('recent-locations')).not.toContainText('תל אביב');
    await recent.nth(2).click(); // חיפה
    await expect(page.getByTestId('location-sheet')).toBeHidden();
    await expect(page.getByTestId('location-bar')).toContainText('חיפה');
    await context.close();
  });
});

test.describe('account and preferences', () => {
  const email = () => `u${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`;

  async function signIn(page: Page, mode: 'הרשמה' | 'התחברות', address: string) {
    await page.goto('/account');
    await page.getByLabel('אימייל').fill(address);
    await page.getByLabel(/סיסמה/).fill('a-good-password');
    await page.getByRole('button', { name: mode, exact: true }).click();
    await expect(page.getByTestId('account-email')).toHaveText(address);
  }
  const savedPrefs = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/v1/me/preferences') && r.request().method() === 'PUT' && r.ok());

  test('preferences set in one session appear in another after login; anonymous data survives login', async ({ browser }) => {
    const address = email();
    // session 1: register, choose a place, ranking mode and radius
    const one = await newUser(browser);
    await one.page.goto('/');
    await one.page.getByRole('button', { name: 'השתמש במיקום שלי' }).click();
    await expect(one.page.getByTestId('option-card').first()).toBeVisible();
    await signIn(one.page, 'הרשמה', address);
    await one.page.getByTestId('account-ranking').getByRole('radio', { name: 'הכי קרוב' }).click();
    const put = savedPrefs(one.page);
    await one.page.getByRole('slider', { name: 'רדיוס חיפוש בק״מ' }).fill('9');
    await put;
    await one.context.close();

    // session 2: another device, used anonymously first (a saved basket), then logs in
    const two = await newUser(browser);
    await two.page.goto('/basket');
    await two.page.getByLabel('חיפוש מוצר').fill('במבה');
    const row = two.page.locator('ul.list li', { hasText: 'במבה' }).filter({ has: two.page.getByRole('button', { name: 'הוספה' }) }).first();
    await row.getByRole('button', { name: 'הוספה' }).click();
    await two.page.getByLabel('שם לשמירת הסל').fill('סל מהמכשיר השני');
    await two.page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await expect(two.page.getByText('הסל נשמר')).toBeVisible();

    await signIn(two.page, 'התחברות', address);
    await expect(two.page.getByTestId('account-note')).toContainText('צורפו לחשבון');
    await expect(two.page.getByTestId('account-radius')).toHaveText('9');
    await expect(two.page.getByTestId('account-ranking').getByRole('radio', { name: 'הכי קרוב' })).toHaveAttribute('aria-checked', 'true');
    // the place chosen in session 1 is this device's location now: home shows its results with no tap
    await two.page.goto('/');
    await expect(two.page.getByTestId('area-name')).toHaveText('תל אביב-יפו');
    await expect(two.page.getByTestId('location-bar')).toContainText('9 ק״מ');
    await expect(two.page.getByTestId('results')).toBeVisible();
    // the anonymous basket survived the login
    await two.page.goto('/basket');
    // the saved basket's row (its load / delete buttons also carry the name, as screen-reader text)
    await expect(two.page.getByText('סל מהמכשיר השני (1 פריטים)')).toBeVisible();
    await two.context.close();
  });

  test('signed in: email shown; logout is a destructive row, never the primary button; afterwards signed out', async ({ browser }) => {
    const { context, page } = await newUser(browser);
    const address = email();
    await signIn(page, 'הרשמה', address);
    const logout = page.getByTestId('logout');
    await expect(logout).toBeVisible();
    await expect(logout).not.toHaveClass(/primary/);
    const color = await logout.evaluate((el) => getComputedStyle(el).color);
    const destructive = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--destructive)';
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(color).toBe(destructive);
    // the only filled (primary) control on the page is not the logout
    expect(await page.locator('.primary').count()).toBe(0);
    await logout.click();
    await expect(page.getByTestId('signed-in')).toHaveCount(0);
    await expect(page.getByLabel('אימייל')).toBeVisible();
    await context.close();
  });
});
