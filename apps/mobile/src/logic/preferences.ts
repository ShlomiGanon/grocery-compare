import type { AuthTokenResponse, Persisted, SettingsResponse } from '@grocery/client';

/** the search radius the app offers (km), the web's range */
export const RADIUS = { min: 1, max: 30 } as const;
export const stepRadius = (r: number, dir: 1 | -1) => Math.min(RADIUS.max, Math.max(RADIUS.min, Math.round(r) + dir));

/** price against distance, in steps of 10 % (the web's slider has 5 %; a stepper wants fewer stops) */
export const stepWeight = (w: number, dir: 1 | -1) => Math.min(1, Math.max(0, Math.round((w + dir * 0.1) * 10) / 10));
export const weightText = (w: number) => `${Math.round((1 - w) * 100)}% מחיר, ${Math.round(w * 100)}% מרחק`;

/**
 * The borrowed-price threshold: the user's value, or the server default (0 = off, shown as null); a saved value outside today's
 * range falls back to the default. Steps of 0.5 within the server's range.
 */
export function ratioShown(user: number | null, range: SettingsResponse['borrowedPriceRatio']): number | null {
  if (user !== null && user >= range.min && user <= range.max) return user;
  return range.default === 0 ? null : Math.min(range.max, Math.max(range.min, range.default));
}
export function stepRatio(user: number | null, range: SettingsResponse['borrowedPriceRatio'], dir: 1 | -1): number {
  const from = ratioShown(user, range) ?? range.max;
  return Math.min(range.max, Math.max(range.min, Math.round((from + dir * 0.5) * 2) / 2));
}

/** what logging out clears: the account's places stay with the account, not on a signed-out device; the basket stays */
export const LOGOUT_PATCH: Partial<Persisted> = { location: null, recentLocations: [], last: null, lastRequestKey: null, clubs: [] };

/** the note after signing up or in (same texts as the web) */
export function signedInNote(mode: 'register' | 'login', r: Pick<AuthTokenResponse, 'merged'>): string {
  if (mode === 'register') return 'החשבון נוצר. הסלים וההעדפות שלכם נשמרים בו.';
  const m = r.merged;
  if (!m || (m.baskets === 0 && !m.preferences)) return 'התחברתם. ההעדפות שלכם נטענו.';
  const parts = [m.baskets > 0 ? `${m.baskets} סלים` : null, m.preferences ? 'העדפות' : null].filter(Boolean);
  return `התחברתם. ${parts.join(' ו')} מהמכשיר הזה צורפו לחשבון.`;
}

/** the sign-in buttons are enabled for an e-mail and a password of at least 8 characters (the server's rule) */
export const canSubmitCredentials = (email: string, password: string) => /^\S+@\S+\.\S+$/.test(email.trim()) && password.length >= 8;
