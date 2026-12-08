import type { Database } from 'better-sqlite3';
import { packSize } from '../catalog/learn';
import type { Size } from '../providers/normalize/size';

/**
 * Pack sizes of the items stores sell, from local data only (DECISIONS.md D-45): `pack_sizes` (PriceIL product-details answers kept
 * for good), then what a chain's own file says about the barcode (`chain_items`). A barcode in neither is absent from the answer; the
 * caller then parses the size from the item's name, as the classic path always did when a lookup failed.
 */
export class PackSizeRepository {
  constructor(private raw: Database) {}

  /** barcode → size (null = looked up, no size given) for the barcodes known locally */
  local(barcodes: readonly string[]): Map<string, Size | null> {
    const out = new Map<string, Size | null>();
    if (!barcodes.length) return out;
    const table = this.raw.prepare('SELECT size_value AS value, size_unit AS unit FROM pack_sizes WHERE barcode = ?');
    const chain = this.raw.prepare('SELECT quantity, unit_of_measure AS unit, is_weighted AS weighted FROM chain_items WHERE barcode = ? AND internal_code = 0 ORDER BY chain_id LIMIT 1');
    for (const code of new Set(barcodes)) {
      const t = table.get(code) as { value: number | null; unit: Size['unit'] | null } | undefined;
      if (t) {
        out.set(code, t.value !== null && t.unit ? { value: t.value, unit: t.unit } : null);
        continue;
      }
      const c = chain.get(code) as { quantity: number | null; unit: string | null; weighted: number } | undefined;
      const size = c && !c.weighted ? packSize(c.quantity, c.unit) : null;
      if (size) out.set(code, size);
    }
    return out;
  }

  /** keeps a product-details answer (null: the source gave no size) */
  put(barcode: string, size: Size | null, now: Date) {
    this.raw
      .prepare('INSERT INTO pack_sizes (barcode, size_value, size_unit, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT (barcode) DO UPDATE SET size_value = excluded.size_value, size_unit = excluded.size_unit, fetched_at = excluded.fetched_at')
      .run(barcode, size?.value ?? null, size?.unit ?? null, now.toISOString());
  }
}
