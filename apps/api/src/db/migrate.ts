import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from 'better-sqlite3';

/** works from src/db (tsx / vitest) and from the bundled dist/ (node) */
function defaultDir() {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, '../../migrations'), join(here, '../migrations'), join(process.cwd(), 'migrations')].find(existsSync) ?? join(here, '../../migrations');
}

/**
 * Tiny forward-only SQL migrator: applies migrations/*.sql in name order, once each, each inside a
 * transaction. Returns the names applied by this call.
 */
export function migrate(raw: Database, dir = defaultDir()): string[] {
  raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\')))');
  const done = new Set((raw.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>).map((r) => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    raw.transaction(() => {
      raw.exec(sql);
      raw.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(f);
    })();
    applied.push(f);
  }
  return applied;
}
