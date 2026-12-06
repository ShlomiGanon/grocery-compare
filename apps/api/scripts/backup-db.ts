import BetterSqlite3 from 'better-sqlite3';
import { backupDatabase, backupDir } from '../src/db/backup';
import { loadEnv } from '../src/config/env';

// pnpm db:backup: one backup of DATABASE_PATH now, into <database folder>/backups, keeping the newest DB_BACKUP_KEEP. Safe while the
// API runs (SQLite online backup). The API also backs up by itself once a day (DB_BACKUP_*).
for (const p of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(p);
    break;
  } catch {
    /* no such file */
  }
}
const env = loadEnv();
if (env.DATABASE_PATH === ':memory:' || env.DATABASE_PATH === '') {
  console.error('DATABASE_PATH is ":memory:": there is no database file to back up');
  process.exit(1);
}
let raw: BetterSqlite3.Database;
try {
  raw = new BetterSqlite3(env.DATABASE_PATH, { readonly: true, fileMustExist: true });
} catch {
  console.error(`no database at ${env.DATABASE_PATH} (pnpm db:setup creates it)`);
  process.exit(1);
}
const { file, removed } = await backupDatabase(raw, { databasePath: env.DATABASE_PATH, keep: env.DB_BACKUP_KEEP });
raw.close();
console.log(`backup written: ${file}`);
console.log(`${removed.length} older backup(s) removed; the newest ${env.DB_BACKUP_KEEP} in ${backupDir({ databasePath: env.DATABASE_PATH })} are kept`);
