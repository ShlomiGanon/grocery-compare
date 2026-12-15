import type { MapMarker, MapSurfaceProps } from './provider';

/**
 * The web build's stand-in for the Google Maps surface: react-native-maps has no web version (its native components fail to load in
 * a browser), and GoogleMapsProvider.availability() never offers Google Maps on web, so OpenStreetMap draws there. Metro picks this
 * file over google-surface.tsx for the web platform only.
 */
export function GoogleSurface<M extends MapMarker>(_props: MapSurfaceProps<M>) {
  return null;
}
