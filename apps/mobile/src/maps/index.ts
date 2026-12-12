import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { mapSettings, type MapsExtra } from './config';
import { GoogleSurface } from './google-surface';
import { makeOsmSurface } from './osm-surface';
import { chooseMapProvider, type MapProvider } from './provider';
import { GoogleMapsProvider, OpenStreetMapProvider } from './providers';

export * from './provider';
export { GoogleMapsProvider, OpenStreetMapProvider } from './providers';

let active: MapProvider | null = null;

/**
 * The map provider of this app (D-49), chosen once: `extra.maps.provider` from app.config.ts (MAP_PROVIDER, default "osm"), or
 * OpenStreetMap when the chosen one cannot draw here (Google without a key for this platform). The reason is logged once.
 */
export function activeMapProvider(): MapProvider {
  if (active) return active;
  const expoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  const { wanted, env, osmTileUrl } = mapSettings(Constants.expoConfig?.extra?.maps as MapsExtra | undefined, Platform.OS, expoGo);
  const userAgent = `GroceryCompare/${Constants.expoConfig?.version ?? '0'} (${Platform.OS})`;
  const { provider, fallbackReason } = chooseMapProvider(wanted, [new OpenStreetMapProvider(makeOsmSurface(osmTileUrl, userAgent)), new GoogleMapsProvider(GoogleSurface)], env);
  if (fallbackReason) console.warn(`[maps] ${fallbackReason}`);
  active = provider;
  return provider;
}

/** lifecycle: frees the active provider (tests, or a settings change that picks another one on the next call) */
export function resetMapProvider(): void {
  active?.dispose();
  active = null;
}
