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

/** drizzle-kit's output folder inside the migrations folder; its entries are recorded as `drizzle/<tag>` */
const DRIZZLE_DIR = 'drizzle';
/** drizzle-kit separates statements with this marker; each part is executed on its own */
const BREAKPOINT = '--> statement-breakpoint';

interface Migration {
  /** the name recorded in schema_migrations */
  name: string;
  /** the statements to execute, in order (comment-only parts dropped) */
  statements: string[];
}

const hasSql = (s: string) => s.split('\n').some((l) => l.trim() && !l.trim().startsWith('--'));

/**
 * Every migration, in the order they apply: first migrations/*.sql in name order (the hand-written 001-008), then the drizzle-kit
 * migrations in the order of migrations/drizzle/meta/_journal.json (docs/PHASE11_LAYER1_DESIGN.md, section 8: one runner, one
 * tracking table; drizzle-kit only generates).
 */
export function listMigrations(dir = defaultDir()): Migration[] {
  const out: Migration[] = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ name: f, statements: [readFileSync(join(dir, f), 'utf8')] }));
  const journal = join(dir, DRIZZLE_DIR, 'meta', '_journal.json');
  if (existsSync(journal)) {
    const { entries } = JSON.parse(readFileSync(journal, 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
    for (const e of [...entries].sort((a, b) => a.idx - b.idx)) {
      const sql = readFileSync(join(dir, DRIZZLE_DIR, `${e.tag}.sql`), 'utf8');
      out.push({ name: `${DRIZZLE_DIR}/${e.tag}`, statements: sql.split(BREAKPOINT).filter(hasSql) });
    }
  }
  return out;
}

function ensureTable(raw: Database) {
  raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\', \'now\')))');
}

/** the names of the migrations this database has not applied yet, in order (for the backup before migrating) */
export function pendingMigrations(raw: Database, dir = defaultDir()): string[] {
  ensureTable(raw);
  const done = new Set((raw.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>).map((r) => r.name));
  return listMigrations(dir)
    .map((m) => m.name)
    .filter((n) => !done.has(n));
}

/**
 * Tiny forward-only migrator: applies every pending migration once, each inside its own transaction, and records it in
 * schema_migrations. Returns the names applied by this call. The caller backs the database up first when anything is pending
 * (bootstrap.ts).
 */
export function migrate(raw: Database, dir = defaultDir()): string[] {
  const pending = new Set(pendingMigrations(raw, dir));
  const applied: string[] = [];
  for (const m of listMigrations(dir)) {
    if (!pending.has(m.name)) continue;
    raw.transaction(() => {
      for (const s of m.statements) raw.exec(s);
      raw.prepare('INSERT INTO schema_migrations(name) VALUES (?)').run(m.name);
    })();
    applied.push(m.name);
  }
  return applied;
}
