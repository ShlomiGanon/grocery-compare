import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { Kysely, SqliteDialect } from 'kysely';
import type { DB, Db } from './schema';

export type { Db };

export interface DbHandle {
  db: Db;
  /** raw better-sqlite3 handle (migrations, pragmas). Application code must go through `db`. */
  raw: BetterSqlite3.Database;
  close(): Promise<void>;
}

/**
 * Opens (creating if needed) the single-file SQLite database.
 * `path` = a file path, or ":memory:" (tests). WAL + foreign keys are enabled.
 */
export function openDatabase(path: string): DbHandle {
  const inMemory = path === ':memory:' || path === '';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const raw = new BetterSqlite3(inMemory ? ':memory:' : path);
  if (!inMemory) raw.pragma('journal_mode = WAL'); // readers don't block the writer; (in-memory DBs have no WAL)
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  raw.pragma('synchronous = NORMAL'); // safe with WAL
  const db = new Kysely<DB>({ dialect: new SqliteDialect({ database: raw }) });
  return {
    db,
    raw,
    // Kysely closes the connection only if it ever used it; a handle used only through `raw` would stay open (and locked on Windows)
    close: async () => {
      await db.destroy();
      if (raw.open) raw.close();
    },
  };
}
