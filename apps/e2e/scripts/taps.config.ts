import { defineConfig } from '@playwright/test';

/**
 * Runs scripts/taps.spec.ts (tap counts of the two journeys) against a web build that is already running (TAPS_WEB, default
 * http://localhost:3000). Like the other demo-data scripts it starts its own demo API on a throw-away database
 * (DATABASE_PATH=:memory:, port 4000) and stops it afterwards; TAPS_API=<url> uses an API already running there instead.
 */
export default defineConfig({
  testDir: '.',
  testMatch: 'taps.spec.ts',
  globalSetup: './taps.global-setup.mjs',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.TAPS_WEB ?? 'http://localhost:3000', locale: 'he-IL' },
});
