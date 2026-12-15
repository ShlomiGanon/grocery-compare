import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { STATES, openState } from '../scripts/states.mjs';
import { buildState, newContext } from '../scripts/ui-setup.mjs';
import { contrastOf, focusRing, targetAudit } from '../scripts/a11y-audit.mjs';

/**
 * Phase 8: accessibility in CI. axe on every screen and sheet state in both colour schemes; touch targets ≥ 44 px on the 390 px
 * phone viewport; a visible focus ring (≥ 3:1) on every control in both schemes; sheets as dialogs (focus in, trapped, Escape,
 * back to the opener); a live region for the auto-refresh; never colour alone; 200 % text and 320 px reflow; and the whole
 * new-user → results journey with the keyboard only.
 */
const WEB = `http://localhost:${process.env.E2E_WEB_PORT ?? '3000'}`;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

/** the home page of a user with no state yet: the onboarding card */
async function onboarding(ctx: BrowserContext) {
  const page = await ctx.newPage();
  await page.goto('/');
  await page.getByTestId('onboarding-basket').waitFor();
  return page;
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.describe.configure({ mode: 'serial' });
    let ctx: BrowserContext;
    let page: Page;
    test.beforeAll(async ({ browser }) => {
      ctx = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
      page = await ctx.newPage();
      await buildState(page, WEB);
    });
    test.afterAll(async () => ctx.close());

    test(`axe: 0 violations on every route and sheet state`, async ({ browser }) => {
      test.setTimeout(180_000);
      const found: Record<string, string[]> = {};
      const fresh = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
      found['/ (new user: onboarding)'] = await axe(await onboarding(fresh));
      await fresh.close();
      for (const s of STATES) {
        await openState(page, WEB, s);
        found[s.name] = await axe(page);
      }
      expect(Object.fromEntries(Object.entries(found).filter(([, v]) => v.length))).toEqual({});
    });

    test('focus ring: visible (2 px, ≥ 3:1) on every control reached with Tab; nothing in the map is a tab stop', async ({ browser }) => {
      test.setTimeout(240_000);
      // its own session: the axe test above ends signed in
      const own = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
      const page = await own.newPage();
      await buildState(page, WEB);
      const bad: string[] = [];
      for (const s of STATES) {
        await openState(page, WEB, s);
        if (!s.sheet) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        let first: string | null = null;
        for (let i = 0; i < 70; i++) {
          await page.keyboard.press('Tab');
          const r = await page.evaluate(focusRing);
          if (!r) continue;
          if (first === null) first = r.el;
          else if (r.el === first) break; // round once (the page, or the sheet's focus trap)
          if (r.inMap) bad.push(`${s.name}: ${r.el} is a tab stop inside the map`);
          if (r.style === 'none' || r.width < 2 || r.ratio < 3) bad.push(`${s.name}: ${r.el} ring ${r.style} ${r.width}px ${r.ratio}:1`);
        }
      }
      await own.close();
      expect(bad).toEqual([]);
    });

    test('non-text contrast ≥ 3:1: focus ring colour, selected segment edge, text-field edge (page, card, sheet)', async () => {
      await openState(page, WEB, STATES.find((s) => s.name === '/ (results)')!);
      const pairs: Array<[string, string]> = [
        ['--tint', '--system-background'],
        ['--tint', '--secondary-background'],
        ['--segment-edge', '--tertiary-fill'],
        ['--field-edge', '--secondary-background'],
        ['--field-edge', '--system-background'],
      ];
      for (const [fg, bg] of pairs) expect(await page.evaluate(contrastOf, { fg, bg }), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
      await page.getByTestId('open-clubs-sheet').click();
      // inside a sheet the backgrounds are the elevated ones
      for (const [fg, bg] of pairs)
        expect(await page.evaluate(contrastOf, { fg, bg, scope: 'dialog[open] .sheet-body' }), `sheet: ${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
      await page.keyboard.press('Escape');
    });
  });
}

test.describe('touch targets and layout (390 px phone)', () => {
  test('every interactive element takes a tap in a 44 px circle, on every screen and sheet state', async ({ browser }) => {
    test.setTimeout(180_000);
    const short: string[] = [];
    const fresh = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
    const p0 = await onboarding(fresh);
    for (const t of await p0.evaluate(targetAudit, 44)) if (!t.ok && !t.disabled) short.push(`onboarding: ${t.el} ${t.box}`);
    await fresh.close();
    const ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await buildState(page, WEB);
    for (const s of STATES) {
      await openState(page, WEB, s);
      for (const t of await page.evaluate(targetAudit, 44)) if (!t.ok && !t.disabled) short.push(`${s.name}: ${t.el} ${t.box}`);
    }
    await ctx.close();
    expect(short).toEqual([]);
  });

  test('200 % text on the phone and a 320 px screen: no sideways scrolling, no clipped button or link labels', async ({ browser }) => {
    test.setTimeout(240_000);
    const problems: string[] = [];
    for (const setup of [{ name: '200% text', width: 390, text: '200%' }, { name: '320 px', width: 320, text: '100%' }]) {
      const ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.setViewportSize({ width: setup.width, height: 800 });
      // the browser's text size setting: the root font size (all type is in rem)
      await ctx.addInitScript((t) => addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = t)), setup.text);
      await buildState(page, WEB);
      for (const s of STATES) {
        await openState(page, WEB, s);
        const r = await page.evaluate(() => {
          const root = document.querySelector('dialog[open]') ?? document.documentElement;
          const sideways = document.documentElement.scrollWidth > innerWidth + 1;
          // a label is clipped when its text runs past the control, or a part of it cuts the text off (ellipsis, overflow hidden).
          // Measured on the visible text itself: a control's invisible hit area (a ::after) or its screen-reader text do not count.
          const cut = (b: HTMLElement) => {
            const box = b.getBoundingClientRect();
            const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
            for (let t = w.nextNode(); t; t = w.nextNode()) {
              const host = t.parentElement!;
              if (!t.textContent!.trim() || host.closest('.sr-only')) continue;
              const range = document.createRange();
              range.selectNodeContents(t);
              for (const r of range.getClientRects())
                if (r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.bottom > box.bottom + 2) return true; // 2 px: line-box rounding
              for (let e: HTMLElement | null = host; e && e !== b.parentElement; e = e.parentElement)
                if (getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) return true;
            }
            return false;
          };
          const clipped = Array.from(root.querySelectorAll<HTMLElement>('button, a.btn, a.disclosure, .row-btn, summary'))
            .filter((b) => b.offsetParent !== null && !b.closest('.leaflet-container'))
            .filter(cut)
            .map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30));
          return { sideways, scroll: document.documentElement.scrollWidth, clipped };
        });
        if (r.sideways) problems.push(`${setup.name} ${s.name}: page is ${r.scroll}px wide`);
        for (const c of r.clipped) problems.push(`${setup.name} ${s.name}: clipped "${c}"`);
      }
      await ctx.close();
    }
    expect(problems).toEqual([]);
  });
});

test.describe('screen reader semantics', () => {
  test.describe.configure({ mode: 'serial' });
  let ctx: BrowserContext;
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
    page = await ctx.newPage();
    await buildState(page, WEB);
  });
  test.afterAll(async () => ctx.close());

  test('results: a list per group, a heading per store, rank, name, total with "שקלים", then "הכי זול", then the comparison line', async () => {
    await page.goto('/');
    const list = page.getByRole('list', { name: 'חנויות עם כל הסל' });
    await expect(list).toBeVisible();
    const n = await page.getByTestId('option-card').count();
    await expect(list.getByRole('listitem')).toHaveCount(n);
    await expect(list.getByRole('heading', { level: 3 })).toHaveCount(n);
    // the accessible text of the first card, in reading order
    const first = page.getByTestId('option-card').first();
    const text = (await first.evaluate((el) => el.textContent ?? '')).replace(/\s+/g, ' ');
    const order = [/^מקום 1/, /שקלים/, /הכי זול/, /מהקרוב ביותר|הקרוב ביותר/].map((re) => text.search(re));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // the comparison line: every amount has its currency word for the ear and the ₪ sign (aria-hidden) for the eye
    const line = page.getByTestId('comparison-line').nth(1);
    await expect(line).toContainText('שקלים');
    await expect(line.locator('[aria-hidden=true]', { hasText: '₪' }).first()).toBeAttached();
    // the map is not read: a one-line summary stands in for it
    await expect(page.getByTestId('results-map')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByTestId('map-summary')).toContainText('פרטי כל חנות ברשימה');
  });

  test('basket controls name the product: "הוסף …", "הפחת …", "הסר …"; quantity changes are spoken', async () => {
    await page.goto('/basket');
    const row = page.locator('ul.list li').filter({ has: page.getByRole('button', { name: /^הוסף / }) }).first();
    const name = (await row.getByRole('button', { name: /^הסר / }).getAttribute('aria-label'))!.replace(/^הסר /, '');
    await expect(row.getByRole('button', { name: `הוסף ${name}` })).toBeVisible();
    await expect(row.getByRole('button', { name: `הפחת ${name}` })).toBeVisible();
    await expect(row.getByRole('group', { name: `כמות ${name}` })).toBeVisible();
    await expect(row.locator('[aria-live=polite]')).toContainText('כמות');
  });

  test('sheets: a dialog named by its title; focus moves in, Tab and Shift+Tab stay inside, Escape closes, focus returns to the opener', async () => {
    await page.goto('/');
    await page.getByTestId('option-card').first().waitFor();
    for (const [opener, title] of [['open-location-sheet', 'מיקום וטווח'], ['open-clubs-sheet', 'מועדוני לקוחות']] as const) {
      await page.getByTestId(opener).focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: title });
      await expect(dialog).toBeVisible();
      expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]'))).toBe(true);
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let i = 0; i < 25; i++) {
          await page.keyboard.press(key);
          expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]')), `${key} #${i + 1} stays in the sheet`).toBe(true);
        }
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId(opener)).toBeFocused();
    }
  });

  test('auto-refresh is announced in a polite live region: "updating", then what came out', async () => {
    await page.goto('/');
    await page.getByTestId('option-card').first().waitFor();
    const live = page.getByTestId('results-announcer');
    await expect(live).toHaveAttribute('role', 'status');
    await expect(live).toHaveText(''); // a result already on screen when the page opens is not news
    const before = await page.getByTestId('ranking-mode').locator('[aria-checked=true]').getAttribute('data-mode');
    await page.getByTestId('ranking-mode').locator('[aria-checked=true]').focus();
    await page.keyboard.press('ArrowLeft'); // RTL: the next segment
    await expect(page.getByTestId('ranking-mode').locator('[aria-checked=true]')).not.toHaveAttribute('data-mode', before!);
    await expect(page.getByTestId('ranking-mode').locator('[aria-checked=true]')).toBeFocused();
    await expect(live).toContainText(/מעדכנים את התוצאות|התוצאות עודכנו/);
    await expect(live).toContainText(/התוצאות עודכנו: \d+ חנויות עם כל הסל\. הזולה: .+ שקלים\./);
  });

  test('never colour alone: cheapest, partial, selected segment, struck and stale prices all say it in text or shape', async () => {
    await page.goto('/');
    await expect(page.getByTestId('cheapest-badge').first()).toHaveText(/הכי זול/);
    await expect(page.getByTestId('cheapest-badge').first().locator('svg')).toBeAttached(); // a check icon as well
    const seg = page.getByTestId('ranking-mode').locator('[aria-checked=true]');
    const style = await seg.evaluate((el) => ({ weight: getComputedStyle(el).fontWeight, shadow: getComputedStyle(el).boxShadow }));
    expect(Number(style.weight)).toBeGreaterThanOrEqual(600);
    expect(style.shadow).toContain('inset');
    // partial stores (if this result has any) are labelled in words
    for (const card of await page.getByTestId('partial-card').all()) {
      await expect(card.getByTestId('partial-total-label')).toHaveText('סכום חלקי');
      await expect(card.getByTestId('missing-badge')).toContainText('לא זמינים');
    }
    // a struck-through price is announced as the old price
    await page.goto('/store/0');
    for (const strike of await page.locator('.strike').all()) await expect(strike.locator('xpath=preceding-sibling::*[1]')).toHaveText(/^\s*(מחיר קודם|מחיר רגיל ליחידה)\s*$/);
  });
});

test('promotion and club prices: "מבצע" / "מועדון" in words with an icon, struck prices named, the club saving in words; axe 0 in both schemes', async ({ browser }) => {
  test.setTimeout(180_000);
  for (const scheme of ['light', 'dark'] as const) {
    const ctx = await newContext(browser, { size: 'mobile', scheme, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    // the demo chains run small-dairy bundles, a yogurt discount and a club-only cleaning discount; every demo club is ticked
    await buildState(page, WEB, ['יוגורט', "קוטג'", 'שמנת', 'אבקת כביסה']);
    await page.goto('/location');
    for (const box of await page.getByRole('checkbox', { name: /מועדון/ }).all()) if ((await box.isEnabled()) && !(await box.isChecked())) await box.check();
    await page.getByRole('button', { name: /^(לתוצאות|השוואת חנויות)$/ }).click();
    await page.waitForSelector('[data-testid=progress]', { state: 'detached', timeout: 60_000 });
    await page.waitForSelector('[data-testid=option-card]', { timeout: 60_000 });
    await expect(page.getByTestId('club-savings').first()).toHaveText(/^חיסכון מועדון/);
    const cards = await page.getByTestId('option-card').count();
    let seen = { promo: false, club: false };
    for (let i = 0; i < cards && !(seen.promo && seen.club); i++) {
      await page.goto(`/store/${i}`);
      await page.getByTestId('item-row').first().waitFor();
      for (const tag of await page.getByTestId('item-promo-tag').all()) {
        const text = (await tag.textContent())!.trim();
        expect(text).toMatch(/^(מבצע|מועדון)$/);
        await expect(tag.locator('svg')).toBeAttached();
        seen = { promo: seen.promo || text === 'מבצע', club: seen.club || text === 'מועדון' };
      }
      for (const strike of await page.locator('.strike').all()) await expect(strike.locator('xpath=preceding-sibling::*[1]')).toHaveText(/^\s*(מחיר קודם|מחיר רגיל ליחידה)\s*$/);
      if (await page.getByTestId('item-promo-tag').count()) expect(await axe(page), `/store/${i} (${scheme})`).toEqual([]);
    }
    expect(seen).toEqual({ promo: true, club: true });
    await ctx.close();
  }
});

test.describe('keyboard only', () => {
  test('a new user reaches the results, a store and a sheet with Tab, Enter and Escape (and typing an address)', async ({ browser }) => {
    test.setTimeout(120_000);
    const ctx = await newContext(browser, { size: 'mobile', reducedMotion: 'reduce' });
    // one address match: chosen at once
    await ctx.route('**/v1/geocode**', (r) => r.fulfill({ json: { items: [{ label: 'דיזנגוף 50, תל אביב', location: { lat: 32.0809, lng: 34.7806 } }] } }));
    const page = await ctx.newPage();
    const focused = () => page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return a ? `${a.tagName.toLowerCase()}|${a.getAttribute('aria-label') ?? ''}|${(a.textContent ?? '').trim().slice(0, 40)}|${a.id}` : '';
    });
    const tabTo = async (match: RegExp, max = 40) => {
      for (let i = 0; i < max; i++) {
        await page.keyboard.press('Tab');
        if (match.test(await focused())) return i + 1;
      }
      throw new Error(`Tab never reached ${match}; last: ${await focused()}`);
    };

    await page.goto('/');
    await page.getByTestId('onboarding-basket').waitFor();
    await tabTo(/^input\|כתובת או עיר/);
    await page.keyboard.type('דיזנגוף 50 תל אביב');
    await page.keyboard.press('Enter');
    // the card (and the focused field) are gone: focus is on the page title, not lost on <body>
    await expect(page.locator('main h1')).toBeFocused();
    await expect(page.getByTestId('option-card').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('progress')).toHaveCount(0, { timeout: 60_000 });
    // Tab from the title reaches the first store card (past the basket and clubs chips and the ranking control; the map is skipped)
    await tabTo(/./, 1);
    for (let i = 0; i < 10 && !(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=option-card]'))); i++) {
      expect(await page.evaluate(() => !!document.activeElement?.closest('.map'))).toBe(false);
      await page.keyboard.press('Tab');
    }
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=option-card]'))).toBe(true);
    // its score details open with Enter, then its line-by-line page
    expect(await focused()).toMatch(/^summary\|/);
    await page.keyboard.press('Enter');
    await expect(page.locator('details[open]').first()).toBeAttached();
    await tabTo(/^a\|\|פירוט מוצר-מוצר/, 5);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/store\/0$/);
    await expect(page.getByTestId('item-row').first()).toBeVisible();
    await tabTo(/^a\|\|חזרה לתוצאות/, 10);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('option-card').first()).toBeVisible();

    // the skip links: the first two Tabs on the page; "to the results" lands on the results' heading, the next Tab in the first card
    await page.reload();
    await page.getByTestId('option-card').first().waitFor();
    await tabTo(/^a\|\|דילוג לתוכן/, 1);
    await tabTo(/^a\|\|דילוג לתוצאות/, 1);
    await page.keyboard.press('Enter');
    expect(await focused()).toMatch(/\|results-list$/);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid=option-card]'))).toBe(true);

    // a sheet with the keyboard: open with Enter, close with Escape, focus back on its button
    await page.reload();
    await page.getByTestId('option-card').first().waitFor();
    await tabTo(/^button\|\|מועדונים/);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'מועדוני לקוחות' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'מועדוני לקוחות' })).toBeHidden();
    expect(await focused()).toMatch(/^button\|\|מועדונים/);
    await ctx.close();
  });
});
