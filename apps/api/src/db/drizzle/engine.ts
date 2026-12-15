import { sqliteTable, text, real } from 'drizzle-orm/sqlite-core';

/**
 * Phase 11 Layer 3 (docs/PHASE11_LAYER3_DESIGN.md; DECISIONS.md D-45): pack sizes of the items a store actually sells, by barcode, so
 * a name-matched line can be compared by unit price without a network call on the request path. Filled by PriceIL's product-details
 * lookups (in the classic path, and in the background after a fast answer).
 */
export const packSizes = sqliteTable('pack_sizes', {
  barcode: text('barcode').primaryKey(),
  /** null with sizeUnit null: looked up, and the source gives no size (the name is parsed instead) */
  sizeValue: real('size_value'),
  sizeUnit: text('size_unit', { enum: ['kg', 'l', 'unit'] }),
  fetchedAt: text('fetched_at').notNull(),
});
