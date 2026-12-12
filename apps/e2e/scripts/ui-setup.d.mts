import type { Browser, BrowserContext, Page } from '@playwright/test';

export function newContext(
  browser: Browser,
  opts?: { size?: 'mobile' | 'desktop'; scheme?: 'light' | 'dark'; reducedMotion?: 'reduce' | 'no-preference' },
): Promise<BrowserContext>;
/** products: the demo product searches to add, one each (default: חלב, לחם, ביצים) */
export function buildState(page: Page, web: string, products?: string[]): Promise<void>;
export function basketPath(web: string): Promise<string>;
