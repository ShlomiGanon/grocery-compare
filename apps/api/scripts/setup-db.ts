import { backupBeforeMigrating, bootstrapData } from '../src/bootstrap';
import { loadEnv } from '../src/config/env';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrate';
import { MockPriceProvider } from '../src/providers/mock/mock-provider';

// Creates the SQLite file, applies migrations and (mock provider) seeds branches + product registry. Idempotent.
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const env = loadEnv();
console.log(`database: ${env.DATABASE_PATH}`);
const handle = openDatabase(env.DATABASE_PATH);
if (env.PRICE_PROVIDER === 'priceil') {
  // PriceIL data (stores, products) is fetched by the API itself: stores are synced in the background on startup.
  await backupBeforeMigrating(handle, console.log, env.DB_BACKUP_KEEP);
  const applied = migrate(handle.raw);
  console.log(applied.length ? `migrations applied: ${applied.join(', ')}` : 'migrations: database already up to date');
  console.log('PRICE_PROVIDER=priceil: stores are synced by the API on startup (first sync takes a few minutes)');
} else {
  await bootstrapData(handle, new MockPriceProvider(), console.log, { backupKeep: env.DB_BACKUP_KEEP });
}
await handle.close();
console.log('database ready');
