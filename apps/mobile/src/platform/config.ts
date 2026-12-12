/**
 * The API's base URL, without /v1 (the client adds it). On a phone, localhost is the phone itself, so there is no default: the
 * value comes from EXPO_PUBLIC_API_URL, for example http://192.168.1.20:4000 for the API on a computer on the same network.
 */
export function apiBaseUrl(value: string | undefined): string {
  const v = value?.trim();
  if (!v) throw new Error('EXPO_PUBLIC_API_URL is not set: set it to the API address the phone can reach, e.g. http://192.168.1.20:4000');
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`EXPO_PUBLIC_API_URL is not a valid URL: ${v}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`EXPO_PUBLIC_API_URL must be http or https: ${v}`);
  if (u.pathname.replace(/\/+$/, '').endsWith('/v1')) throw new Error(`EXPO_PUBLIC_API_URL must not end with /v1 (the client adds it): ${v}`);
  return v.replace(/\/+$/, '');
}
