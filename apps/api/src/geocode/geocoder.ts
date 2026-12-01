import type { GeocodeResult } from '@grocery/shared';
import { ResilientHttpClient } from '../providers/http';

export interface GeocodeOptions {
  /**
   * Only places that are a settlement or a part of one (city, town, village, suburb, quarter, neighbourhood...), never a street or a
   * building. A city NAME geocoded as free text otherwise matches a same-named street in another town: "אבן יהודה", "מעלות" and
   * "אריאל" all came back as streets in Jerusalem, putting every branch of those towns 35-140 km away from where it is.
   */
  settlement?: boolean;
}

export interface Geocoder {
  search(query: string, o?: GeocodeOptions): Promise<GeocodeResult[]>;
}

/** Nominatim `addresstype`s that name a settlement or a part of one */
const SETTLEMENT_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'municipality', 'suburb', 'quarter', 'neighbourhood', 'city_district', 'borough', 'isolated_dwelling', 'locality']);

/**
 * Nominatim (dev). Public instance: max 1 req/s, identify the app, no heavy use.
 * `countrycodes=il,ps`: OpenStreetMap files the towns of Judea and Samaria under "ps", and with "il" alone Nominatim cannot return
 * them at all (מודיעין עילית, קרני שומרון, גבעת זאב were "not found"; אריאל and אפרת matched streets inside Israel instead).
 * Results are still limited to Israel and the West Bank by the caller's bounding box (IL_BOUNDS).
 */
export class NominatimGeocoder implements Geocoder {
  private http: ResilientHttpClient;
  constructor(baseUrl: string, userAgent = 'grocery-compare/0.1 (price comparison app)') {
    this.http = new ResilientHttpClient({ baseUrl, rps: 1, timeoutMs: 6000, maxRetries: 2, headers: { 'user-agent': userAgent } });
  }
  async search(q: string, o: GeocodeOptions = {}) {
    const rows = await this.http.getJson<Array<{ display_name: string; lat: string; lon: string; addresstype?: string }>>('search', {
      q, format: 'jsonv2', countrycodes: 'il,ps', 'accept-language': 'he', limit: 5,
    });
    return rows
      .filter((r) => !o.settlement || SETTLEMENT_TYPES.has(r.addresstype ?? ''))
      .map((r) => ({ label: r.display_name, location: { lat: Number(r.lat), lng: Number(r.lon) } }));
  }
}

/** Google Geocoding API (prod). Key from env, biased to Israel, Hebrew results. */
export class GoogleGeocoder implements Geocoder {
  private http: ResilientHttpClient;
  constructor(private apiKey: string) {
    this.http = new ResilientHttpClient({ baseUrl: 'https://maps.googleapis.com/maps/api/', rps: 20, timeoutMs: 5000, maxRetries: 2 });
  }
  async search(q: string, o: GeocodeOptions = {}) {
    const r = await this.http.getJson<{ status: string; results: Array<{ formatted_address: string; types?: string[]; geometry: { location: { lat: number; lng: number } } }> }>('geocode/json', {
      address: q, key: this.apiKey, region: 'il', language: 'he',
    });
    if (r.status !== 'OK' && r.status !== 'ZERO_RESULTS') throw new Error(`Google geocoding error: ${r.status}`);
    const settlement = (t: string[] = []) => t.some((x) => ['locality', 'sublocality', 'neighborhood', 'administrative_area_level_3', 'colloquial_area'].includes(x));
    return r.results
      .filter((x) => !o.settlement || settlement(x.types))
      .slice(0, 5)
      .map((x) => ({ label: x.formatted_address, location: x.geometry.location }));
  }
}
