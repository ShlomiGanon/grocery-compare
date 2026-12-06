import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit only generates migrations from the schema; it never applies them. The single runner in src/db/migrate.ts applies
 * migrations/*.sql (001-008) and then migrations/drizzle in journal order, recording both in schema_migrations.
 *
 * Do not run `drizzle-kit generate` until the legacy mirror (src/db/drizzle/legacy.ts) is complete and the no-op baseline exists
 * (docs/PHASE11_LAYER1_DESIGN.md, section 8); before that it would emit CREATE TABLE statements for tables 001-008 already create.
 */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/drizzle/index.ts',
  out: './migrations/drizzle',
  tablesFilter: ['!products_fts*', '!schema_migrations'],
  strict: true,
  verbose: true,
});
