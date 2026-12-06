import type { UserLocation } from '@grocery/client';

/** the part of expo-location's permission answer the flow needs */
export interface PermissionLike {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
}

/**
 * The next step after a tap on "השתמש במיקום שלי" (HIG Privacy: ask in context, explain before the system prompt). Nothing is asked
 * on launch:
 * - `explain`: never asked: show why first; the system prompt comes only from the explanation's own button;
 * - `request`: the explanation was shown (or the user can be asked again after a "not now"): show the system prompt;
 * - `locate`: allowed: read the position;
 * - `blocked`: refused for good: say how to allow it in Settings, and offer the address field.
 */
export function locationStep(p: PermissionLike, explained: boolean): 'explain' | 'request' | 'locate' | 'blocked' {
  if (p.status === 'granted') return 'locate';
  if (!p.canAskAgain) return 'blocked';
  if (p.status === 'undetermined' && !explained) return 'explain';
  return 'request';
}

/** the explanation shown before the system prompt */
export const LOCATION_EXPLANATION = 'המיקום משמש רק כדי למצוא את החנויות הקרובות אליכם ולחשב מרחק. הוא נשמר במכשיר ובהעדפות שלכם, ולא נאסף ברקע.';
export const LOCATION_BLOCKED = 'הגישה למיקום כבויה עבור האפליקציה. אפשר להפעיל אותה בהגדרות המכשיר, או להזין כתובת.';
export const LOCATION_FAILED = 'לא הצלחנו לאתר את המיקום. נסו שוב, או הזינו כתובת.';

/** the device position as the place to compare from */
export function deviceLocation(coords: { latitude: number; longitude: number }): UserLocation {
  return { lat: coords.latitude, lng: coords.longitude, label: 'המיקום הנוכחי שלי' };
}
