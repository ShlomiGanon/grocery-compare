import type { CompareOption } from '@grocery/client';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface MapPin {
  key: string;
  coordinate: LatLng;
  /** the rank of the store's card in the list, written on the pin */
  label: string;
  /** a store that lacks items: a hollow pin under the filled ones, so it never looks like a recommendation (as on the web) */
  partial: boolean;
}

export interface MapRegion extends LatLng {
  latitudeDelta: number;
  longitudeDelta: number;
}

/** room around the outermost points, as a share of the span (the web fits with 30 px of padding) */
const PAD = 0.25;
/** the smallest span shown, about 1.1 km north to south, so one nearby store does not zoom the map in to the street */
const MIN_DELTA = 0.01;

/** the pins of a result: full baskets first, then the partial stores; a store with no known location is never on the map */
export function mapPins(full: CompareOption[], partial: CompareOption[]): MapPin[] {
  const pin = (o: CompareOption, isPartial: boolean): MapPin | null =>
    o.distanceKm === null
      ? null
      : { key: o.store.id, coordinate: { latitude: o.store.location.lat, longitude: o.store.location.lng }, label: String(o.rank), partial: isPartial };
  return [...full.map((o) => pin(o, false)), ...partial.map((o) => pin(o, true))].filter((p): p is MapPin => p !== null);
}

/** the view that holds the user and every pin, with padding and a minimum span */
export function fitRegion(user: { lat: number; lng: number }, pins: MapPin[]): MapRegion {
  const lats = [user.lat, ...pins.map((p) => p.coordinate.latitude)];
  const lngs = [user.lng, ...pins.map((p) => p.coordinate.longitude)];
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * (1 + 2 * PAD), MIN_DELTA),
    longitudeDelta: Math.max((maxLng - minLng) * (1 + 2 * PAD), MIN_DELTA),
  };
}

/**
 * What VoiceOver / TalkBack hears instead of the map: the map repeats the list, so it is one picture with this summary (the web's
 * text), and the list after it names every store.
 */
export function mapSummary(pins: MapPin[]): string {
  const shown = pins.filter((p) => !p.partial).length;
  const partial = pins.length - shown;
  return `מפה: המיקום שלך ו-${shown} החנויות עם כל הסל${partial ? `, ועוד ${partial} חנויות שחסרים בהן מוצרים` : ''}. פרטי כל חנות ברשימה שאחרי המפה.`;
}
