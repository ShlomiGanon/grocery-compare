/**
 * Every screen and sheet state the accessibility scripts check (targets.mjs, axe.mjs), after buildState() has put a basket, a
 * location and a comparison on screen. The signed-in account is last: it registers a new account in this browser context.
 */
export const STATES = [
  { name: '/basket', path: '/basket' },
  { name: '/basket (search results)', path: '/basket', search: 'חלב' },
  { name: '/location', path: '/location' },
  { name: '/ (results)', path: '/', ready: '[data-testid=option-card]', map: true },
  { name: '/ (results, score details open)', path: '/', ready: '[data-testid=option-card]', map: true, details: true },
  { name: '/ + location sheet', path: '/', ready: '[data-testid=option-card]', sheet: 'open-location-sheet' },
  { name: '/ + clubs sheet', path: '/', ready: '[data-testid=option-card]', sheet: 'open-clubs-sheet' },
  { name: '/store/0', path: '/store/0', ready: '[data-testid=item-row]' },
  { name: '/account (signed out)', path: '/account', ready: 'input[type=email]' },
  { name: '/account (signed in)', path: '/account', ready: 'input[type=email]', signIn: true },
];

export async function openState(page, web, s) {
  await page.goto(web + s.path, { waitUntil: 'load' });
  if (s.ready) await page.waitForSelector(s.ready, { timeout: 30_000 });
  // the results map draws its markers when the browser is idle: check it with its markers
  if (s.map) await page.waitForSelector('.leaflet-marker-icon', { timeout: 10_000 });
  if (s.search) {
    const answer = page.waitForResponse((r) => r.url().includes('/v1/products/search'));
    await page.fill('input[type=search]', s.search);
    await answer;
    await page.waitForSelector('ul.list li button');
  }
  if (s.details) await page.locator('details summary').first().click();
  if (s.sheet) {
    await page.getByTestId(s.sheet).click();
    await page.waitForSelector('dialog[open]');
  }
  if (s.signIn) {
    await page.fill('input[type=email]', `a11y-${Date.now()}@example.com`);
    await page.fill('input[type=password]', 'a11y-password');
    await page.getByRole('button', { name: 'הרשמה' }).click();
    await page.waitForSelector('[data-testid=signed-in]');
  }
  await page.waitForTimeout(300);
}
