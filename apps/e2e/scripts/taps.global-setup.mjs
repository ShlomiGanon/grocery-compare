import { demoApi } from './demo-api.mjs';

/**
 * Global setup of scripts/taps.config.ts: like the other demo-data scripts, start a demo API on a throw-away database
 * (DATABASE_PATH=:memory:) on port 4000 and stop it when the run ends. TAPS_API=<url> uses an API already running there instead
 * (the one the web build calls; Playwright's own command line takes no --api flag).
 */
export default async function globalSetup() {
  if (process.env.TAPS_API) {
    console.error(`taps: using the API at ${process.env.TAPS_API}`);
    return;
  }
  await demoApi({ web: process.env.TAPS_WEB ?? 'http://localhost:3000' });
}
