import { compareRequest, launchAction, type LaunchAction, type Persisted } from '@grocery/client';

/** a saved result older than this is compared again when the app opens (newer ones are shown as they are); same as the web */
export const RESULT_FRESH_MS = 15 * 60_000;

/** the request key of a state (the JSON of its comparison request), or null when it cannot be compared */
export function requestKeyOf(s: Persisted): string | null {
  const r = compareRequest(s);
  return r ? JSON.stringify(r) : null;
}

/** the saved result is recent and answers exactly the current settings: shown as it is, not compared again */
export function savedResultIsFresh(s: Persisted, now: number): boolean {
  if (!s.last) return false;
  const at = Date.parse(s.last.meta.generatedAt);
  return Number.isFinite(at) && now - at < RESULT_FRESH_MS && s.lastRequestKey === requestKeyOf(s);
}

export interface LaunchPlan {
  /** which screen the app opens on (README, Journeys) */
  action: LaunchAction;
  /**
   * what the comparison does at launch: `none` (nothing to compare yet), `show` (the saved result is fresh: 0 taps, no request),
   * `refresh` (compare now; the saved result, if any, stays on screen meanwhile)
   */
  compare: 'none' | 'show' | 'refresh';
  /** a new user (no place, no basket, nothing compared, no recent places): the starter basket is fetched */
  fetchSampleBasket: boolean;
}

/** what the app does when it opens, from the saved state alone */
export function launchPlan(s: Persisted, now: number): LaunchPlan {
  const action = launchAction(s);
  const fetchSampleBasket = !s.location && !s.last && s.basket.length === 0 && s.recentLocations.length === 0;
  if (action !== 'compare') return { action, compare: 'none', fetchSampleBasket };
  return { action, compare: savedResultIsFresh(s, now) ? 'show' : 'refresh', fetchSampleBasket };
}

/**
 * The auto-refresh after a settings change (same rule as the web): once a comparison has been made, a state whose request differs
 * from the one on screen is compared again after a short pause; a state that went back to the one on screen cancels a run for the
 * settings in between.
 */
export function refreshDecision(s: Persisted, runningKey: string | null): 'wait' | 'schedule' | 'cancel-running' | 'none' {
  const key = requestKeyOf(s);
  const compared = !!s.last || !!s.lastRequestKey;
  if (!compared || !key) return 'none';
  if (key === s.lastRequestKey) return runningKey && runningKey !== key ? 'cancel-running' : 'none';
  return runningKey === key ? 'wait' : 'schedule';
}
