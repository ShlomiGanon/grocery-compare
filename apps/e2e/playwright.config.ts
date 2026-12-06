import { defineConfig, devices } from '@playwright/test';

// E2E_WEB_PORT / E2E_API_PORT move the test servers off 3000/4000, e.g. to run the suite next to the app with real prices
const WEB_PORT = process.env.E2E_WEB_PORT ?? '3000';
const API_PORT = process.env.E2E_API_PORT ?? '4000';
const WEB = `http://localhost:${WEB_PORT}`;
const API = `http://localhost:${API_PORT}`;

// Both servers are started here. The API runs on a throw-away in-memory SQLite database + MockPriceProvider
// + in-memory LRU cache, so no external services or Docker are needed. Outside CI, servers already running on these ports are
// reused (so a real-data app on the same ports would be tested instead: stop it, or pick other ports).
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: WEB, locale: 'he-IL', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @grocery/api start:dev', // tsx; independent of the production build
      url: `${API}/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // the whole suite talks to one API within a couple of minutes: lift the per-client rate limits so tests never meet RATE_LIMITED
      env: { DATABASE_PATH: ':memory:', PORT: API_PORT, CORS_ORIGINS: WEB, NODE_ENV: 'development', LOG_LEVEL: 'warn', PRICE_PROVIDER: 'mock', RATE_LIMIT_MAX: '10000', COMPARE_RATE_LIMIT_MAX: '10000' },
    },
    {
      command: `pnpm --filter @grocery/web exec next dev -p ${WEB_PORT}`,
      url: WEB,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { NEXT_PUBLIC_API_URL: API },
    },
  ],
});
