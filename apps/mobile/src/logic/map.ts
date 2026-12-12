import type { CompareOption } from '@grocery/client';
import { regionAround, type LatLng, type MapRegion } from '../maps/provider';

export type { LatLng, MapRegion };

export interface MapPin {
  key: string;
  coordinate: LatLng;
  /** the rank of the store's card in the list, written on the pin */
  label: string;
  /** a store that lacks items: a hollow pin under the filled ones, so it never looks like a recommendation (as on the web) */
  partial: boolean;
}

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
  return regionAround({ latitude: user.lat, longitude: user.lng }, pins.map((p) => p.coordinate));
}

/** what the map draws, in drawing order: the user's dot, then the partial stores, then the full baskets on top of them */
export type ResultMarker = { key: string; coordinate: LatLng } & ({ kind: 'user' } | { kind: 'store'; pin: MapPin });

export function resultMarkers(user: { lat: number; lng: number }, pins: MapPin[]): ResultMarker[] {
  return [
    { key: 'user', kind: 'user', coordinate: { latitude: user.lat, longitude: user.lng } },
    ...[...pins.filter((p) => p.partial), ...pins.filter((p) => !p.partial)].map((pin): ResultMarker => ({ key: pin.key, kind: 'store', coordinate: pin.coordinate, pin })),
  ];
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
