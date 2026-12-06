import type { Promo } from '../engine/types';
import type { StoredPromotion } from './repo';

/** the club id a user ticks for a chain's club code, e.g. "7290055700007:2" (data/clubs.json lists the names) */
export const chainClubId = (chainId: string, code: string) => `${chainId}:${code}`;

/**
 * Stored promotions of one store → engine promotions over the basket's product ids. A promotion covers a basket product when one of
 * the product's barcodes (its PriceIL aliases, and the barcode this store's price was found under) is among the promotion's items;
 * a promotion covering none of the basket is dropped. Club promotions get the chain's club id; public ones none.
 */
export function toEnginePromos(stored: StoredPromotion[], barcodesOf: ReadonlyMap<string, ReadonlySet<string>>): Promo[] {
  const out: Promo[] = [];
  for (const s of stored) {
    const codes = new Set(s.barcodes);
    const productIds = [...barcodesOf].filter(([, bs]) => [...bs].some((b) => codes.has(b))).map(([pid]) => pid);
    if (!productIds.length) continue;
    const base = {
      id: s.promoKey,
      label: s.description || 'מבצע',
      clubId: s.clubId === '0' ? null : chainClubId(s.chainId, s.clubId),
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      minPurchase: s.minPurchase,
      maxApplications: s.maxApplications,
      scope: 'item' as const,
      productIds,
    };
    if (s.rule === 'bundle' && s.minQty && s.discountedPrice !== null) out.push({ ...base, rule: 'bundle', quantity: s.minQty, price: s.discountedPrice });
    else if (s.rule === 'unit_price' && s.discountedPrice !== null) out.push({ ...base, rule: 'unit_price', price: s.discountedPrice, ...(s.minQty ? { minQty: s.minQty } : {}) });
    else if (s.rule === 'percent' && s.discountRate !== null) out.push({ ...base, rule: 'percent', percent: s.discountRate, ...(s.minQty ? { minQty: s.minQty } : {}) });
  }
  return out;
}
