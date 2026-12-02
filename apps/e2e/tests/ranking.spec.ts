import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Phase 4: ranking modes, the partial-basket group, the comparison line and the auto-refresh (debounced, deduplicated, a newer
 * comparison cancels an older stream). Demo data.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const isCompare = (url: string) => url.includes('/v1/baskets/compare') || url.includes('/v1/compare/stream');

async function geoPage(browser: Browser) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL' });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  /** the comparison requests the page sends, with their body (POST) or query (stream) */
  const sent: Array<{ url: string; body: any }> = [];
  page.on('request', (r) => {
    if (!isCompare(r.url())) return;
    const q = new URL(r.url()).searchParams.get('q');
    sent.push({ url: r.url(), body: q ? JSON.parse(Buffer.from(q, 'base64url').toString('utf8')) : r.postDataJSON() });
  });
  return { context, page, sent };
}
async function addProduct(page: Page, query: string, name: string) {
  await page.getByLabel('חיפוש מוצר').fill(query);
  const row = page.locator('ul.list li', { hasText: name }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'הוספה' }).click();
}
async function firstComparison(page: Page) {
  await page.goto('/basket');
  await addProduct(page, 'חלב', 'חלב טרי 3%');
  await addProduct(page, 'יוגורט', 'יוגורט טבעי');
  await page.getByRole('link', { name: 'העדפות' }).click();
  await page.getByRole('button', { name: /השתמש במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await expect(page.getByTestId('option-card').first()).toBeVisible();
  await expect(page.getByTestId('results')).toBeVisible(); // not updating any more
}
const totals = async (page: Page, testId: string) =>
  (await page.getByTestId(testId).locator('.total').allTextContents()).map((t) => Number(t.replace(/[^\d.]/g, '')));

test.describe('ranking modes', () => {
  test('default is cheapest: the full basket with the lowest total is first, partial stores only after every full one', async ({ browser }) => {
    const { context, page, sent } = await geoPage(browser);
    await firstComparison(page);
    await expect(page.getByTestId('ranking-mode').getByRole('radio', { name: 'הכי זול' })).toHaveAttribute('aria-checked', 'true');
    expect(sent.at(-1)!.body.preferences.rankingMode).toBe('cheapest');
    const full = await totals(page, 'option-card');
    expect(full.length).toBeGreaterThan(1);
    expect(full).toEqual([...full].sort((a, b) => a - b));
    // the partial group follows every full basket, and each card says what is missing and that its total is partial
    const group = page.getByTestId('partial-group');
    await expect(group).toBeVisible();
    const lastFull = page.getByTestId('option-card').last();
    expect(await lastFull.evaluate((el, g) => !!(el.compareDocumentPosition(g!) & Node.DOCUMENT_POSITION_FOLLOWING), await group.elementHandle())).toBe(true);
    const partialCard = group.getByTestId('partial-card').first();
    await expect(partialCard.getByTestId('missing-badge')).toHaveText(/^\d+ מתוך 2 מוצרים לא זמינים$/);
    await expect(partialCard.getByTestId('partial-total-label')).toHaveText('סכום חלקי');
    await expect(partialCard.getByTestId('comparison-line')).toContainText('על אותם מוצרים');
    // the comparison line of the first card, with tabular numerals
    const line = page.getByTestId('option-card').first().getByTestId('comparison-line');
    await expect(line).toContainText('הזול ביותר');
    expect(await line.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain('tabular-nums');
    await expect(page.getByTestId('option-card').nth(1).getByTestId('comparison-line')).toHaveText(/^\+[\d.]+\s₪שקלים מהזול ביותר · /); // Intl he-IL (a no-break space before ₪); "שקלים" is screen-reader text (Phase 8)
    await context.close();
  });

  test('switching the mode re-ranks with no extra tap; old results stay visible, dimmed, until the new ones arrive', async ({ browser }) => {
    const { context, page, sent } = await geoPage(browser);
    await firstComparison(page);
    const before = sent.length;
    // hold the next comparison for a moment to see the dimmed previous results
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/v1/baskets/compare', async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole('radio', { name: 'הכי קרוב' }).click();
    await expect(page.getByTestId('results-updating')).toBeVisible();
    await expect(page.getByTestId('results-updating').getByTestId('option-card').first()).toBeVisible(); // still there, dimmed
    await expect(page.getByTestId('results-updating')).toHaveCSS('opacity', '0.5'); // after the short fade
    release();
    await expect(page.getByTestId('results')).toBeVisible();
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)!.body.preferences.rankingMode).toBe('nearest');
    const km = (await page.getByTestId('option-card').getByTestId('store-where').allTextContents()).map((t) => Number(/([\d.]+) ק״מ/.exec(t)?.[1] ?? NaN));
    expect(km.filter((x) => !Number.isNaN(x))).toEqual([...km.filter((x) => !Number.isNaN(x))].sort((a, b) => a - b));
    await expect(page.getByTestId('option-card').first()).toContainText(/הקרוב ביותר/);
    // the choice is kept on this device
    await page.reload();
    await expect(page.getByRole('radio', { name: 'הכי קרוב' })).toHaveAttribute('aria-checked', 'true');
    await context.close();
  });

  test('a burst of setting changes sends one request; changing back to what is on screen sends none', async ({ browser }) => {
    const { context, page, sent } = await geoPage(browser);
    await firstComparison(page);
    const before = sent.length;
    // three changes within a few milliseconds: only the last one is compared, once
    await page.evaluate(() => {
      for (const name of ['הכי קרוב', 'משוקלל', 'הכי קרוב']) [...document.querySelectorAll<HTMLButtonElement>('[role=radio]')].find((b) => b.textContent === name)!.click();
    });
    await expect(page.getByTestId('results')).toBeVisible();
    await page.waitForTimeout(800); // well past the 400 ms debounce
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)!.body.preferences.rankingMode).toBe('nearest');
    // away and back within the debounce: the result on screen already answers it, nothing is sent
    await page.evaluate(() => {
      for (const name of ['משוקלל', 'הכי קרוב']) [...document.querySelectorAll<HTMLButtonElement>('[role=radio]')].find((b) => b.textContent === name)!.click();
    });
    await page.waitForTimeout(800);
    expect(sent.length).toBe(before + 1);
    await context.close();
  });

  test('changing the radius or a club updates the results with no extra tap', async ({ browser }) => {
    const { context, page, sent } = await geoPage(browser);
    await firstComparison(page);
    const before = sent.length;
    await page.getByRole('link', { name: 'העדפות' }).click();
    await expect(page.getByRole('button', { name: 'לתוצאות' })).toBeVisible(); // "compare" was for the first run only
    await expect(page.getByTestId('auto-refresh-note')).toBeVisible();
    await page.getByLabel('רדיוס חיפוש בק״מ').fill('12');
    await expect.poll(() => sent.length).toBe(before + 1);
    expect(sent.at(-1)!.body.radiusKm).toBe(12);
    await page.getByLabel(/מועדון שופרסל/).check();
    await expect.poll(() => sent.length).toBe(before + 2);
    expect(sent.at(-1)!.body.preferences.clubs).toEqual(['shufersal_club']);
    await page.getByRole('button', { name: 'לתוצאות' }).click();
    await expect(page.getByTestId('results')).toBeVisible();
    expect(sent.length).toBe(before + 2); // opening the results asks nothing more: they are already current
    await context.close();
  });
});

test('a newer comparison cancels an older stream that is still running', async ({ browser }) => {
  const { context, page, sent } = await geoPage(browser);
  await firstComparison(page);
  // from here on the server "streams" (as with real prices); the first stream never finishes on its own
  await page.route('**/v1/settings', async (route) => {
    const real = await route.fetch();
    const body = await real.json();
    await route.fulfill({ response: real, json: { ...body, compare: { ...body.compare, streaming: true } } });
  });
  await page.reload();
  await expect(page.getByTestId('results')).toBeVisible();
  const aborted: string[] = [];
  page.on('requestfailed', (r) => isCompare(r.url()) && aborted.push(r.failure()?.errorText ?? ''));
  let streams = 0;
  await page.route('**/v1/compare/stream**', async (route) => {
    streams++;
    if (streams === 1) return; // hold the first stream open: no answer, the page must cancel it
    await route.continue();
  });
  const before = sent.length;
  await page.getByRole('radio', { name: 'הכי קרוב' }).click();
  await expect.poll(() => streams).toBe(1);
  await expect(page.getByTestId('results-updating')).toBeVisible();
  await page.getByRole('radio', { name: 'משוקלל' }).click();
  await expect.poll(() => streams).toBe(2);
  await expect.poll(() => aborted.length).toBe(1); // the first stream was closed by the page
  await expect(page.getByTestId('results')).toBeVisible();
  expect(sent.slice(before).map((s) => s.body.preferences.rankingMode)).toEqual(['nearest', 'balanced']);
  await expect(page.getByRole('radio', { name: 'משוקלל' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('option-card').first()).toContainText('הבחירה המשתלמת ביותר');
  await context.close();
});
