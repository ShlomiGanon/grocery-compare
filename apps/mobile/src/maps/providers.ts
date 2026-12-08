import type { ComponentType } from 'react';
import { MapProvider, type Availability, type MapEnvironment, type MapSurfaceProps } from './provider';
import { OSM_ATTRIBUTION } from './osm-tiles';

/**
 * The two providers (D-49). Their surfaces (React Native components) are passed in, so the classes themselves stay free of React
 * Native and are tested with vitest; `./index.ts` wires the real surfaces.
 */

/** OpenStreetMap tiles drawn as images: every platform, Expo Go included, no key. The default. */
export class OpenStreetMapProvider extends MapProvider {
  readonly id = 'osm' as const;
  readonly name = 'OpenStreetMap';
  readonly attribution = OSM_ATTRIBUTION;
  constructor(readonly Surface: ComponentType<MapSurfaceProps<any>>) {
    super();
  }
  availability(): Availability {
    return { ok: true };
  }
}

/**
 * Google Maps through `react-native-maps` (PROVIDER_GOOGLE), only with a key in this build for this platform: Android needs
 * GOOGLE_MAPS_ANDROID_API_KEY, iOS needs GOOGLE_MAPS_IOS_API_KEY (which also adds the Google Maps SDK to the iOS build). Without one
 * the SDK draws an empty grey map, so the provider says it is not available and OpenStreetMap is used. Expo Go is treated as having no
 * key: on iOS it has no Google Maps SDK at all, and a development build reports the same environment as Expo Go, so "Expo Go carries
 * Expo's key on Android" cannot be told apart from "a development build without a key".
 */
export class GoogleMapsProvider extends MapProvider {
  readonly id = 'google' as const;
  readonly name = 'Google Maps';
  readonly attribution = 'Google'; // drawn by the SDK itself
  constructor(readonly Surface: ComponentType<MapSurfaceProps<any>>) {
    super();
  }
  availability(env: MapEnvironment): Availability {
    if (env.platform === 'ios' && env.expoGo) return { ok: false, reason: 'Expo Go on iOS has no Google Maps SDK' };
    if (env.platform === 'android') return env.googleKeys.android ? { ok: true } : { ok: false, reason: 'no Google Maps key for Android in this build (GOOGLE_MAPS_ANDROID_API_KEY)' };
    if (env.platform === 'ios') return env.googleKeys.ios ? { ok: true } : { ok: false, reason: 'no Google Maps key for iOS in this build (GOOGLE_MAPS_IOS_API_KEY)' };
    return { ok: false, reason: `Google Maps is not offered on ${env.platform}` };
  }
}
