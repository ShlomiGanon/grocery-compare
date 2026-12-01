import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Phase 6: chain identity in the store rows (data/chains.json), "הכי זול" as text + icon, hollow pins for partial stores, the
 * location / clubs bottom sheets on the results page, dark mode and reduced motion. Demo data in Tel Aviv.
 */
const TLV = { latitude: 32.0809, longitude: 34.7806 };
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function resultsPage(browser: Browser, opts: { colorScheme?: 'light' | 'dark'; reducedMotion?: 'reduce' | 'no-preference' } = {}) {
  const context = await browser.newContext({ geolocation: TLV, permissions: ['geolocation'], locale: 'he-IL', ...opts });
  const page = await context.newPage();
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }));
  await page.goto('/');
  for (const [q, name] of [['חלב', 'חלב טרי 3%'], ['יוגורט', 'יוגורט טבעי']]) {
    await page.getByLabel('חיפוש מוצר').fill(q);
    const row = page.locator('ul.list li', { hasText: name }).filter({ has: page.getByRole('button', { name: 'הוספה' }) }).first();
    await row.getByRole('button', { name: 'הוספה' }).click();
  }
  await page.getByRole('link', { name: /המשך למיקום והעדפות/ }).click();
  await page.getByRole('button', { name: /השתמשו במיקום שלי/ }).click();
  await expect(page.getByText(/מיקום נבחר/)).toBeVisible();
  await page.getByRole('button', { name: 'השוואת חנויות' }).click();
  await expect(page.getByTestId('results')).toBeVisible();
  return { context, page };
}

const cssVar = (page: Page, sel: string, name: string) => page.locator(sel).first().evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);

test.describe('visual identity', () => {
  test('store rows carry the chain identity: two-colour stripe, tint, generic icon; unknown chains stay neutral', async ({ browser }) => {
    const { context, page } = await resultsPage(browser);
    const rows = page.locator('[data-testid=option-card], [data-testid=partial-card]');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const chain = await row.getAttribute('data-chain');
      // no logo is approved: every row shows the generic cart icon in the 36 px container
      await expect(row.locator('.chain-icon svg')).toHaveCount(1);
      await expect(row.locator('.chain-icon img')).toHaveCount(0);
      const box = await row.locator('.chain-icon').boundingBox();
      expect(Math.round(box!.width)).toBe(36);
      if (chain === 'mega' || chain === 'generic') {
        // demo chain without colours, or a chain the registry does not know: no stripe, no tint
        await expect(row).not.toHaveClass(/branded/);
      } else {
        await expect(row).toHaveClass(/branded/);
        const stripe = await row.evaluate((el) => getComputedStyle(el, '::before').backgroundImage);
        expect(stripe).toContain('linear-gradient');
      }
    }
    // Rami Levy (demo chain mirrors the real one): blue + red stripe, the name in --label (blue fails 4.5:1 on its tint)
    const rami = page.locator('[data-chain=rami_levy]').first();
    if (await rami.count()) {
      expect(await rami.evaluate((el) => el.style.getPropertyValue('--brand'))).toBe('#1579F2');
      expect(await rami.evaluate((el) => el.style.getPropertyValue('--brand2'))).toBe('#E61E25');
      expect(await rami.evaluate((el) => el.style.getPropertyValue('--brand-name-light'))).toBe('');
    }
    await context.close();
  });

  test('"הכי זול" is text with a check icon on the cheapest full basket, never colour alone', async ({ browser }) => {
    const { context, page } = await resultsPage(browser);
    const badges = page.getByTestId('cheapest-badge');
    await expect(badges.first()).toBeVisible();
    await expect(badges.first()).toHaveText('הכי זול');
    await expect(badges.first().locator('svg')).toHaveCount(1);
    const totals = (await page.getByTestId('option-card').locator('.total').allTextContents()).map((t) => Number(t.replace(/[^\d.]/g, '')));
    const min = Math.min(...totals);
    const withBadge = page.getByTestId('option-card').filter({ has: page.getByTestId('cheapest-badge') });
    for (const t of (await withBadge.locator('.total').allTextContents()).map((x) => Number(x.replace(/[^\d.]/g, '')))) expect(t).toBe(min);
    await expect(page.getByTestId('partial-card').getByTestId('cheapest-badge')).toHaveCount(0);
    // the badge stays on the cheapest store in another ranking mode
    await page.getByRole('radio', { name: 'הכי קרוב' }).click();
    await expect(page.getByTestId('results')).toBeVisible();
    await expect(page.getByTestId('cheapest-badge').first()).toBeVisible();
    await context.close();
  });

  test('partial stores are hollow grey pins with a legend', async ({ browser }) => {
    const { context, page } = await resultsPage(browser);
    const partial = await page.getByTestId('partial-card').count();
    await expect(page.locator('.pin.partial')).toHaveCount(partial);
    if (partial > 0) {
      await expect(page.getByTestId('map-legend')).toContainText('חסרים מוצרים');
      expect(await page.locator('.pin.partial').first().evaluate((el) => getComputedStyle(el).borderStyle)).toBe('dashed');
    }
    await context.close();
  });

  test('location and clubs open in bottom sheets: Escape, backdrop and the close button close them, focus returns', async ({ browser }) => {
    const { context, page } = await resultsPage(browser);
    const opener = page.getByTestId('open-location-sheet');
    await opener.click();
    const sheet = page.getByTestId('location-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { name: 'מיקום וטווח' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: /השתמשו במיקום שלי/ })).toBeVisible();
    await expect(sheet.getByRole('slider', { name: 'רדיוס חיפוש בק״מ' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    await page.getByTestId('open-clubs-sheet').click();
    const clubs = page.getByTestId('clubs-sheet');
    await expect(clubs.getByRole('heading', { name: 'מועדוני לקוחות' }).first()).toBeVisible();
    // a tap on the backdrop (outside the sheet, above it) closes it
    await page.mouse.click(10, 10);
    await expect(clubs).toBeHidden();

    await page.getByTestId('open-clubs-sheet').click();
    await clubs.getByRole('button', { name: 'סגירה' }).click();
    await expect(clubs).toBeHidden();

    // a change in the sheet re-runs the comparison by itself (auto-refresh), like on /location
    await page.getByTestId('open-clubs-sheet').click();
    const box = clubs.getByRole('checkbox').first();
    await box.check();
    await expect(page.getByTestId('open-clubs-sheet')).toContainText('(1)');
    await context.close();
  });

  test('dark mode switches the tokens; every page keeps its large title', async ({ browser }) => {
    const { context, page } = await resultsPage(browser, { colorScheme: 'dark' });
    expect(await cssVar(page, 'body', '--system-background')).toBe('#000000');
    expect(await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(0, 0, 0)');
    for (const [path, title] of [['/', 'בנו את הסל'], ['/location', 'מיקום והעדפות'], ['/results', 'תוצאות'], ['/account', 'חשבון']]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: title })).toHaveClass(/large-title/);
    }
    await context.close();
  });

  test('reduced motion: no slide, scale or count-up; the list is complete at once', async ({ browser }) => {
    const { context, page } = await resultsPage(browser, { reducedMotion: 'reduce' });
    const anim = await page.getByTestId('option-card').first().evaluate((el) => getComputedStyle(el).animationName);
    expect(['fade-in', 'none']).toContain(anim);
    await page.getByRole('radio', { name: 'הכי קרוב' }).click();
    await expect(page.getByTestId('results')).toBeVisible();
    await expect(page.locator('.countup.running')).toHaveCount(0);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName !== 'fade-in').length)).toBe(0);
    await context.close();
  });
});
