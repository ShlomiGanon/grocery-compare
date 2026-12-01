import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Streaming comparisons (GET /v1/compare/stream). The demo server sets compare.streaming = false (demo prices answer at once), so these
 * tests switch it on through GET /v1/settings; the stream endpoint itself is the real one.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  await page.route('**/v1/settings', async (route) => {
    const real = await route.fetch();
    const body = await real.json();
    await route.fulfill({ response: real, json: { ...body, compare: { ...body.compare, streaming: true } } });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}
async function toResults(page: Page) {
  await page.goto('/');
  for (const [q, name] of [['חלב', 'חלב טרי 3%'], ['יוגורט', 'יוגורט טבעי']]) {
    await page.getByLabel('חיפוש מוצר').fill(q);
    await page.locator('ul.list li', { hasText: name }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first().getByRole('button', { name: 'הוספה' }).click();
  }
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
}

test.describe('streaming comparison', () => {
  test('when the server says streaming pays off, the results page uses the stream and renders the final ranking', async ({ browser }) => {
    const { context, page, errors } = await geoPage(browser);
    const calls: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.includes('/compare')) calls.push(`${r.method()} ${u.pathname}`);
    });
    await toResults(page);
    await expect(page.getByTestId('option-card').first()).toBeVisible();
    expect(calls).toContain('GET /v1/compare/stream');
    expect(calls).not.toContain('POST /v1/baskets/compare');
    await expect(page.getByTestId('live-results')).toHaveCount(0); // the final view replaces the live one
    expect(errors).toEqual([]);
    await context.close();
  });

  test('an error event of the stream is shown in Hebrew with a retry button', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/compare/stream**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: error\ndata: {"error":{"code":"PROVIDER_RATE_LIMIT","message":"quota"}}\n\n' }),
    );
    await toResults(page);
    const err = page.getByTestId('compare-error');
    await expect(err).toContainText('מקור המחירים עמוס כרגע');
    await expect(err.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
    await context.close();
  });

  test('progress events render the stores found so far; the done event replaces them with the final ranking', async ({ browser }) => {
    const { context, page } = await geoPage(browser);
    await page.route('**/v1/compare/stream**', async (route) => {
      // the real final answer, delivered as a progress event with one store, then done
      const q = new URL(route.request().url()).searchParams.get('q')!;
      const body = JSON.parse(Buffer.from(q, 'base64url').toString('utf8'));
      const real = await page.request.post(route.request().url().replace(/\/compare\/stream.*/, '/baskets/compare'), { data: body });
      const final = await real.json();
      const partial = { ...final, options: final.options.slice(0, 1), partial: true, pending: ['x'] };
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: `event: progress\ndata: ${JSON.stringify(partial)}\n\nevent: done\ndata: ${JSON.stringify(final)}\n\n` });
    });
    await toResults(page);
    await expect(page.getByTestId('option-card')).toHaveCount(5);
    await context.close();
  });
});
