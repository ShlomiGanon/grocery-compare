import type { MapEnvironment } from './provider';
import { OSM_TILE_URL, validTileTemplate } from './osm-tiles';

/** what `app.config.ts` puts in `extra.maps` (only booleans about the keys: the keys themselves go to the native build only) */
export interface MapsExtra {
  provider?: string | null;
  googleKeys?: { android?: boolean; ios?: boolean };
  osmTileUrl?: string | null;
}

/** the map settings of this build and environment, from the app config (unknown or missing values mean the defaults) */
export function mapSettings(extra: MapsExtra | undefined, platform: string, expoGo: boolean): { wanted: string | null; env: MapEnvironment; osmTileUrl: string } {
  return {
    wanted: extra?.provider ?? null,
    env: { platform, expoGo, googleKeys: { android: extra?.googleKeys?.android === true, ios: extra?.googleKeys?.ios === true } },
    osmTileUrl: validTileTemplate(extra?.osmTileUrl) ?? OSM_TILE_URL,
  };
}
