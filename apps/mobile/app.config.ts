import type { ConfigContext, ExpoConfig } from 'expo/config';
import withReactNativeMaps from 'react-native-maps/app.plugin.js';

/**
 * app.json plus the map settings (D-49), read from the environment when the app is started or built (never committed):
 *
 * - MAP_PROVIDER: "osm" (the default: OpenStreetMap, no key) or "google".
 * - GOOGLE_MAPS_ANDROID_API_KEY / GOOGLE_MAPS_IOS_API_KEY: the Google Maps keys. react-native-maps' config plugin is applied here,
 *   not listed in `plugins`, so a key goes only into the native project at prebuild (AndroidManifest.xml, Info.plist): `plugins` is
 *   part of the public config embedded in the app, its mods are not. The app's JavaScript sees only whether a key is there. Without
 *   a key for a platform, Google Maps is not offered there and OpenStreetMap is drawn. A Google Maps key in an app can still be read
 *   out of the installed binary (Google's design): restrict it in Google Cloud to the app's package / bundle id.
 * - MAP_OSM_TILE_URL: another OpenStreetMap tile server (https, with {z}, {x} and {y}); the default is tile.openstreetmap.org.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const env = process.env;
  const android = env.GOOGLE_MAPS_ANDROID_API_KEY?.trim() || undefined;
  const ios = env.GOOGLE_MAPS_IOS_API_KEY?.trim() || undefined;
  const out: ExpoConfig = {
    ...config,
    name: config.name ?? 'Grocery Compare',
    slug: config.slug ?? 'grocery-compare',
    extra: {
      ...config.extra,
      maps: { provider: env.MAP_PROVIDER?.trim() || 'osm', googleKeys: { android: Boolean(android), ios: Boolean(ios) }, ...(env.MAP_OSM_TILE_URL?.trim() ? { osmTileUrl: env.MAP_OSM_TILE_URL.trim() } : {}) },
    },
  };
  return android || ios ? withReactNativeMaps(out, { ...(android ? { androidGoogleMapsApiKey: android } : {}), ...(ios ? { iosGoogleMapsApiKey: ios } : {}) }) : out;
};
