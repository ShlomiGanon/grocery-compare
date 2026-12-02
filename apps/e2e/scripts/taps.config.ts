import { defineConfig } from '@playwright/test';

/**
 * Runs scripts/taps.spec.ts (tap counts of the two journeys) against servers that are already running: an API with
 * PRICE_PROVIDER=mock and a web build pointing at it. TAPS_WEB selects the web URL (default http://localhost:3000).
 */
export default defineConfig({
  testDir: '.',
  testMatch: 'taps.spec.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.TAPS_WEB ?? 'http://localhost:3000', locale: 'he-IL' },
});
