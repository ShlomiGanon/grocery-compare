/**
 * Shared setup for the browser scripts (axe.mjs, visual.mjs): a mobile or desktop context on demo data with a three-item basket,
 * the GPS location set to Tel Aviv and one comparison on screen. Each script starts its own demo API on a
 * throw-away database unless --api is given (demo-api.mjs); run a web build whose NEXT_PUBLIC_API_URL points at it (port 4000).
 */
import { chromium } from '@playwright/test';

export const VIEWPORTS = {
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  desktop: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
};
const TEL_AVIV = { latitude: 32.0809, longitude: 34.7806 };

export function arg(name, fallback) {
  const args = process.argv.slice(2);
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

/**
 * gpu: Chromium's full headless mode with GPU rasterisation, as on a phone. The default headless shell rasterises on the CPU, so
 * under CPU throttling it charges every painted frame to the slowed CPU, which a phone's GPU compositor would not.
 */
export async function launch({ gpu = false } = {}) {
  return gpu ? chromium.launch({ channel: 'chromium', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] }) : chromium.launch();
}

/** a new context: size = mobile | desktop, scheme = light | dark; map tiles are blanked (third-party, not ours) */
export async function newContext(browser, { size = 'mobile', scheme = 'light', reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({
    ...VIEWPORTS[size],
    locale: 'he-IL',
    colorScheme: scheme,
    reducedMotion,
    geolocation: TEL_AVIV,
    permissions: ['geolocation'],
  });
  await ctx.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 204, body: '' }));
  return ctx;
}

async function addFirst(page, q) {
  await page.fill('input[type=search]', '');
  const answer = page.waitForResponse((r) => r.url().includes('/v1/products/search') && new URL(r.url()).searchParams.get('q') === q);
  await page.fill('input[type=search]', q);
  await answer;
  const btn = page.locator('ul.list li button:has-text("הוספה")').first();
  await btn.waitFor();
  await btn.click();
}

/** the basket builder: /basket from v0.7 (the home page is the results), / before */
export async function basketPath(web) {
  return (await fetch(web + '/basket')).ok ? '/basket' : '/';
}

/** basket of demo products (three by default), location by GPS, first comparison; ends on the results with the results on screen */
export async function buildState(page, web, products = ['חלב', 'לחם', 'ביצים']) {
  await page.goto(web + (await basketPath(web)));
  for (const q of products) await addFirst(page, q);
  await page.goto(web + '/location');
  await page.getByRole('button', { name: /השתמש(ו)? במיקום שלי/ }).click();
  await page.getByText(/המיקום הנוכחי שלי/).first().waitFor();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await page.waitForSelector('[data-testid=progress]', { state: 'detached', timeout: 60_000 });
  await page.waitForSelector('[data-testid=option-card]', { timeout: 60_000 });
}
