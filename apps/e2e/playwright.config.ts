import { defineConfig, devices } from '@playwright/test';

const WEB = 'http://localhost:3000';
const API = 'http://localhost:4000';

// Both servers are started here. The API runs on a throw-away in-memory SQLite database + MockPriceProvider
// + in-memory LRU cache, so no external services or Docker are needed. Outside CI, already-running servers are reused.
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
      env: { DATABASE_PATH: ':memory:', PORT: '4000', CORS_ORIGINS: WEB, NODE_ENV: 'development', LOG_LEVEL: 'warn', PRICE_PROVIDER: 'mock', RATE_LIMIT_MAX: '10000', COMPARE_RATE_LIMIT_MAX: '10000' },
    },
    {
      command: 'pnpm --filter @grocery/web exec next dev -p 3000',
      url: WEB,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { NEXT_PUBLIC_API_URL: API },
    },
  ],
});
