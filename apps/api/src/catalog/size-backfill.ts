import type { BasketPriceProvider } from '../providers/price-provider';
import type { KyselyProductRegistry } from './kysely-registry';

export interface BackfillLog {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/**
 * Fills in the pack size of every saved product that has none, from the source's own product fields
 * (GET /products/:barcode: quantity, unitQty, unitOfMeasure, qtyInPackage, falling back to the name). Products are looked up by the
 * first barcode of their group; requests go through the client's rate limiter, so a large backlog just takes a while.
 */
export async function backfillSizes(
  registry: KyselyProductRegistry,
  provider: BasketPriceProvider,
  opts: { limit?: number; log?: BackfillLog } = {},
): Promise<{ checked: number; updated: number; failed: number }> {
  const todo = await registry.unsizedBarcodes(provider.name, opts.limit ?? 500);
  const out = { checked: 0, updated: 0, failed: 0 };
  for (const { productId, barcode } of todo) {
    out.checked++;
    await provider.waitForCapacity?.(8); // low priority: leave at least 8 requests of every window for interactive compares
    try {
      const d = await provider.productDetails(barcode);
      if (d?.size) {
        await registry.setSize(productId, d.size);
        out.updated++;
      }
    } catch (e) {
      out.failed++;
      opts.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'size backfill: product lookup failed');
    }
  }
  opts.log?.info(out, `size backfill finished: ${out.updated} of ${out.checked} products got a pack size`);
  return out;
}
