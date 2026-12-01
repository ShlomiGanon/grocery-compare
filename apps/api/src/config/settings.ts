import type { Env } from './env';

/**
 * Settings a client may read and the ranges it may choose from (GET /v1/settings). Every value comes from the environment
 * (config/env.ts holds the defaults), so changing a default or an allowed range means editing .env only: the server validation and
 * the web UI's controls both read these.
 */
export function publicSettings(env: Pick<Env, 'PRICEIL_MAX_BORROWED_PRICE_RATIO' | 'PRICEIL_MIN_BORROWED_PRICE_RATIO' | 'PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT' | 'MAX_UNLOCATED_STORES' | 'COMPARE_BUDGET_MS' | 'SHOW_PARTIAL_STORES'>, o: { streaming?: boolean } = {}) {
  return {
    borrowedPriceRatio: {
      /** used when the user has not chosen one; 0 = the check is off */
      default: env.PRICEIL_MAX_BORROWED_PRICE_RATIO,
      min: env.PRICEIL_MIN_BORROWED_PRICE_RATIO,
      max: env.PRICEIL_MAX_BORROWED_PRICE_RATIO_LIMIT,
    },
    unlocatedStores: { maxPerComparison: env.MAX_UNLOCATED_STORES },
    compare: {
      budgetMs: env.COMPARE_BUDGET_MS,
      streaming: o.streaming ?? false,
      /** stores with missing items are listed after the full-basket ones */
      showPartialStores: env.SHOW_PARTIAL_STORES,
      /** ranking modes a comparison accepts, and the default */
      rankingModes: ['cheapest', 'nearest', 'balanced'] as Array<'cheapest' | 'nearest' | 'balanced'>,
      defaultRankingMode: 'cheapest' as const,
    },
  };
}
export type PublicSettings = ReturnType<typeof publicSettings>;

/** null when the value is allowed, else the reason (Hebrew-free: it goes into an English error message) */
export function borrowedRatioProblem(value: number | undefined, s: PublicSettings): string | null {
  if (value === undefined) return null;
  const { min, max } = s.borrowedPriceRatio;
  return value >= min && value <= max ? null : `borrowedPriceRatio must be between ${min} and ${max}`;
}
