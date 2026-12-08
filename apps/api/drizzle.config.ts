import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit only generates migrations from the schema; it never applies them. The single runner in src/db/migrate.ts applies
 * migrations/*.sql (001-008) and then migrations/drizzle in journal order, recording both in schema_migrations.
 *
 * To add a table or a column: change src/db/drizzle/*.ts → `pnpm db:generate` → review the SQL → run the tests (the list and drift
 * tests in src/db/migrate.test.ts fail until the new migration is listed) → commit the schema, the SQL and meta/ together. The
 * baseline (0000_baseline) is a no-op that only gives drizzle-kit the tables of 001-008 (src/db/drizzle/legacy.ts).
 */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/drizzle/index.ts',
  out: './migrations/drizzle',
  tablesFilter: ['!products_fts*', '!schema_migrations'],
  strict: true,
  verbose: true,
});
