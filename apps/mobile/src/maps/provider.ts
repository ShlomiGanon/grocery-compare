import type { ComponentType, ReactNode } from 'react';

/**
 * The map layer (D-49): what a screen needs from a map, so no screen depends on a map SDK. A provider says whether it can draw here
 * (initialization), gives the component that draws the map with its markers and follows region changes (rendering, markers, camera)
 * and frees what it holds (lifecycle). Two providers exist: OpenStreetMap (the default: tiles drawn as images, no SDK and no key) and
 * Google Maps (`react-native-maps`, needs a key per platform). Free of React Native, so it is tested with vitest.
 */

export type MapProviderId = 'osm' | 'google';
export const MAP_PROVIDER_IDS: readonly MapProviderId[] = ['osm', 'google'];
/** the provider used when none is configured, or when the configured one cannot draw here */
export const DEFAULT_MAP_PROVIDER: MapProviderId = 'osm';

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** what the map shows: a centre and the span around it, in degrees (react-native-maps' Region) */
export interface MapRegion extends LatLng {
  latitudeDelta: number;
  longitudeDelta: number;
}

/** a point drawn on the map; the caller draws what it looks like (`renderMarker`), centred on the point; later markers on top */
export interface MapMarker {
  key: string;
  coordinate: LatLng;
}

export interface MapSurfaceProps<M extends MapMarker = MapMarker> {
  /** the camera: a new region moves the map (controlled) */
  region: MapRegion;
  markers: readonly M[];
  renderMarker: (marker: M) => ReactNode;
  /** called once the map can be seen (tiles laid out, or the SDK's map ready) */
  onReady?: () => void;
  testID?: string;
}

/** where the app runs, as far as a map provider cares */
export interface MapEnvironment {
  platform: 'ios' | 'android' | 'web' | string;
  /** a Google Maps key is configured for this platform's build (the key itself never reaches the app's JavaScript) */
  googleKeys: { android: boolean; ios: boolean };
  /** running inside Expo Go or a development build (Expo's StoreClient environment): no Google Maps key of ours */
  expoGo: boolean;
}

export type Availability = { ok: true } | { ok: false; reason: string };

export abstract class MapProvider {
  abstract readonly id: MapProviderId;
  /** for logs and the README: the map's name */
  abstract readonly name: string;
  /** the data licence notice the surface shows (the SDK's own for Google) */
  abstract readonly attribution: string;
  /** the component that draws the map: a still picture of `region` with `markers` (no pan, zoom, rotate or tilt) */
  abstract readonly Surface: ComponentType<MapSurfaceProps<any>>;

  /** initialization: whether the provider can draw in this environment (platform, keys), and why not */
  abstract availability(env: MapEnvironment): Availability;

  /** the camera for a centre and points: every point shown, with room around them and a minimum span */
  regionAround(center: LatLng, points: readonly LatLng[]): MapRegion {
    return regionAround(center, points);
  }

  /** lifecycle: frees what the provider holds between surfaces; a surface frees its own when it unmounts */
  dispose(): void {}
}

/** room around the outermost points, as a share of the span (the web fits with 30 px of padding) */
const PAD = 0.25;
/** the smallest span shown, about 1.1 km north to south, so one nearby store does not zoom the map in to the street */
const MIN_DELTA = 0.01;

export function regionAround(center: LatLng, points: readonly LatLng[]): MapRegion {
  const lats = [center.latitude, ...points.map((p) => p.latitude)];
  const lngs = [center.longitude, ...points.map((p) => p.longitude)];
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max((maxLat - minLat) * (1 + 2 * PAD), MIN_DELTA),
    longitudeDelta: Math.max((maxLng - minLng) * (1 + 2 * PAD), MIN_DELTA),
  };
}

/**
 * The provider to use: the configured one when it can draw here, else OpenStreetMap, with the reason (logged once). An unknown or
 * empty setting means the default.
 */
export function chooseMapProvider(wanted: string | null | undefined, providers: readonly MapProvider[], env: MapEnvironment): { provider: MapProvider; fallbackReason: string | null } {
  const byId = new Map(providers.map((p) => [p.id, p]));
  const fallback = byId.get(DEFAULT_MAP_PROVIDER);
  if (!fallback) throw new Error('the OpenStreetMap provider is always registered');
  const id = (wanted ?? '').trim().toLowerCase() || DEFAULT_MAP_PROVIDER;
  const chosen = byId.get(id as MapProviderId);
  if (!chosen) return { provider: fallback, fallbackReason: `unknown map provider "${id}"; using ${fallback.name}` };
  const ok = chosen.availability(env);
  if (ok.ok) return { provider: chosen, fallbackReason: null };
  if (chosen === fallback) throw new Error(`${fallback.name} cannot draw here: ${ok.reason}`);
  return { provider: fallback, fallbackReason: `${chosen.name} is not available (${ok.reason}); using ${fallback.name}` };
}
