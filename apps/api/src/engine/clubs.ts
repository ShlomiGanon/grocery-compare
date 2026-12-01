import type { Promo } from './types';

export interface ClubContext {
  /** the store's chain has club data from the price source (demo clubs in demo mode; none from PriceIL today) */
  chainHasClubData: boolean;
  /** the clubs the user said they belong to */
  userClubs: ReadonlySet<string>;
}

/**
 * The one place that decides which loyalty-club pricing counts, in demo and real mode alike (docs/CLUBS_DATA.md). Regular promotions
 * always count. A club-only promotion counts only when the store's chain has club data AND the user is a member of that club; a
 * chain without club data never has a price changed by a club, whatever the user ticked. There are no estimated discount rules:
 * a club price exists only when the source supplies it (as a club-only `unit_price` promotion for a member price).
 */
export function applyClubPricing(promos: readonly Promo[], ctx: ClubContext): { promos: Promo[]; ignoredClubPromos: number } {
  const kept: Promo[] = [];
  let ignoredClubPromos = 0;
  for (const p of promos) {
    if (!p.clubId) kept.push(p);
    else if (ctx.chainHasClubData && ctx.userClubs.has(p.clubId)) kept.push(p);
    else ignoredClubPromos++;
  }
  return { promos: kept, ignoredClubPromos };
}
