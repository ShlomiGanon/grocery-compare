/**
 * The API for the demo-data scripts (measure.mjs --demo, fps.mjs, axe.mjs, visual.mjs, targets.mjs, sr-tree.mjs).
 *
 * By default each script starts its own API on demo data with a throw-away database, DATABASE_PATH=:memory:, so a measurement can
 * never touch apps/api/data/grocery.db, and stops it when the script exits. It listens on port 4000, where a web build made with the
 * default NEXT_PUBLIC_API_URL looks for it; rate limits are raised for the measurement and CORS allows the --web origin.
 *
 * --api URL: use an API that is already running there instead (it must be the one the web build calls; start it with
 * DATABASE_PATH=:memory: for demo runs). Without --api, a port that is already taken is an error rather than silently reused.
 */
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../api');

function argValue(name) {
  const args = process.argv.slice(2);
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
}

const portTaken = (port) =>
  new Promise((done) => {
    const s = createConnection({ port, host: '127.0.0.1' });
    s.once('connect', () => (s.destroy(), done(true)));
    s.once('error', () => done(false));
  });

/**
 * Returns { url, started }. Starts the demo API unless --api is given (or `start` is false, as for measure.mjs --real, which needs
 * the real database and its prices).
 */
export async function demoApi({ web = 'http://localhost:3000', port = 4000, start = true } = {}) {
  const given = argValue('api');
  if (given || !start) return { url: (given ?? `http://localhost:${port}`).replace(/\/$/, ''), started: false };

  if (await portTaken(port)) {
    console.error(
      `port ${port} is already in use. These scripts start their own demo API on a throw-away database (DATABASE_PATH=:memory:); ` +
        `stop the process on port ${port}, or pass --api http://localhost:${port} to use the API running there as it is.`,
    );
    process.exit(2);
  }
  const url = `http://localhost:${port}`;
  const child = spawn(process.execPath, [resolve(API_DIR, 'node_modules/tsx/dist/cli.mjs'), 'src/main.ts'], {
    cwd: API_DIR,
    env: {
      ...process.env,
      DATABASE_PATH: ':memory:',
      PRICE_PROVIDER: 'mock',
      PORT: String(port),
      CORS_ORIGINS: new URL(web).origin,
      NODE_ENV: 'development',
      LOG_LEVEL: 'warn',
      RATE_LIMIT_MAX: '10000',
      COMPARE_RATE_LIMIT_MAX: '10000',
      DB_BACKUP_ENABLED: 'false',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  let exited = false;
  child.once('exit', () => (exited = true));
  // the API must not keep the script alive: when the script's own work is done it exits, and the exit handler stops the API
  child.unref();
  child.stderr.unref?.();
  process.once('exit', () => child.kill());
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(130));

  for (let i = 0; i < 180; i++) {
    if (exited) break;
    try {
      const res = await fetch(`${url}/v1/health`);
      if (res.ok) {
        console.error(`demo API started on ${url} (DATABASE_PATH=:memory:, PRICE_PROVIDER=mock)`);
        return { url, started: true };
      }
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  console.error(`the demo API did not become healthy on ${url}${stderr ? `:\n${stderr.slice(-2000)}` : ''}`);
  process.exit(1);
}
