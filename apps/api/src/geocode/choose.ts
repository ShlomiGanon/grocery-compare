import type { Env } from '../config/env';
import { GoogleGeocoder, NominatimGeocoder, type Geocoder } from './geocoder';

export interface StoreGeocoderChoice {
  geocoder: Geocoder;
  name: 'google' | 'nominatim';
  /** gap between geocodes during the first bulk pass */
  initialIntervalMs: number;
  /** gap during later, recurring passes */
  periodicIntervalMs: number;
}

/**
 * Geocoder used to place stores. Google Geocoding when GOOGLE_GEOCODING_KEY (or GOOGLE_GEOCODING_API_KEY) is set: fast, no
 * recurring-use limit. Otherwise public Nominatim under its usage policy: identified User-Agent, results cached (SQLite),
 * at most 1 request/s for a one-time bulk job on a single thread, and at most 4 requests/min for recurring runs.
 */
export function chooseStoreGeocoder(env: Pick<Env, 'GOOGLE_GEOCODING_KEY' | 'GOOGLE_GEOCODING_API_KEY' | 'NOMINATIM_URL' | 'NOMINATIM_USER_AGENT'>): StoreGeocoderChoice {
  const key = env.GOOGLE_GEOCODING_KEY ?? env.GOOGLE_GEOCODING_API_KEY;
  if (key) return { geocoder: new GoogleGeocoder(key), name: 'google', initialIntervalMs: 50, periodicIntervalMs: 50 };
  return { geocoder: new NominatimGeocoder(env.NOMINATIM_URL, env.NOMINATIM_USER_AGENT), name: 'nominatim', initialIntervalMs: 1100, periodicIntervalMs: 15_000 };
}
