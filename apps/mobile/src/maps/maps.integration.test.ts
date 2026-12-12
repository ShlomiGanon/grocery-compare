import { describe, expect, it } from 'vitest';
import type { CompareOption } from '@grocery/client';
import appConfig from '../../app.config';
import { fitRegion, mapPins, resultMarkers } from '../logic/map';
import { mapSettings, type MapsExtra } from './config';
import { tileLayout } from './osm-tiles';
import { chooseMapProvider } from './provider';
import { GoogleMapsProvider, OpenStreetMapProvider } from './providers';

/**
 * From the build's settings to what is drawn: app.config.ts → the app's settings → the chosen provider → (OpenStreetMap) the tiles
 * and where each marker of a real-shaped result falls. The React Native surfaces themselves need a device (see the mobile README).
 */
function opt(id: string, rank: number, lat: number, lng: number, distanceKm: number | null = 1): CompareOption {
  return { rank, distanceKm, store: { id, location: { lat, lng } } } as unknown as CompareOption;
}
const OsmSurface = () => null;
const GoogleSurface = () => null;
const registry = () => [new OpenStreetMapProvider(OsmSurface), new GoogleMapsProvider(GoogleSurface)];

function build(env: Record<string, string>, platform: string, expoGo = false) {
  const saved = { ...process.env };
  try {
    for (const k of ['MAP_PROVIDER', 'GOOGLE_MAPS_ANDROID_API_KEY', 'GOOGLE_MAPS_IOS_API_KEY', 'MAP_OSM_TILE_URL']) delete process.env[k];
    Object.assign(process.env, env);
    const config = appConfig({ config: { name: 'Grocery Compare', slug: 'grocery-compare', extra: {} } } as never);
    const s = mapSettings(config.extra?.maps as MapsExtra, platform, expoGo);
    return { ...chooseMapProvider(s.wanted, registry(), s.env), osmTileUrl: s.osmTileUrl };
  } finally {
    process.env = saved;
  }
}

describe('the map, end to end (without a device)', () => {
  const user = { lat: 32.08, lng: 34.78 };
  const full = [opt('a', 1, 32.09, 34.79), opt('b', 2, 32.1, 34.81), opt('far', 3, 32.0, 34.9), opt('nowhere', 4, 0, 0, null)];
  const partial = [opt('p', 5, 32.06, 34.75)];

  it('out of the box (no settings, no key): OpenStreetMap draws every marker inside the map', () => {
    for (const platform of ['ios', 'android']) {
      const { provider, fallbackReason, osmTileUrl } = build({}, platform);
      expect(provider.id).toBe('osm');
      expect(provider.Surface).toBe(OsmSurface);
      expect(fallbackReason).toBeNull();

      const pins = mapPins(full, partial);
      const region = fitRegion(user, pins);
      const markers = resultMarkers(user, pins);
      expect(markers.map((m) => m.key)).toEqual(['user', 'p', 'a', 'b', 'far']); // user under, partial under full, no unknown location
      const layout = tileLayout(region, 360, 220, osmTileUrl);
      expect(layout.tiles.length).toBeGreaterThan(0);
      for (const m of markers) {
        const at = layout.toBox(m.coordinate);
        expect(at.left).toBeGreaterThan(0);
        expect(at.left).toBeLessThan(360);
        expect(at.top).toBeGreaterThan(0);
        expect(at.top).toBeLessThan(220);
      }
    }
  });

  it('Google Maps chosen but no key yet: OpenStreetMap, with the reason', () => {
    const r = build({ MAP_PROVIDER: 'google' }, 'android');
    expect(r.provider.id).toBe('osm');
    expect(r.fallbackReason).toMatch(/GOOGLE_MAPS_ANDROID_API_KEY/);
  });

  it('Google Maps chosen with a key: Google Maps on that platform only', () => {
    const env = { MAP_PROVIDER: 'google', GOOGLE_MAPS_ANDROID_API_KEY: 'test-android-key' };
    expect(build(env, 'android').provider.Surface).toBe(GoogleSurface);
    expect(build(env, 'ios').provider.id).toBe('osm');
    expect(build({ ...env, GOOGLE_MAPS_IOS_API_KEY: 'test-ios-key' }, 'ios', true).provider.id).toBe('osm'); // Expo Go on iOS
  });

  it('another tile server reaches the tiles; an unsafe one does not', () => {
    const pins = mapPins(full, partial);
    const tilesOf = (env: Record<string, string>) => tileLayout(fitRegion(user, pins), 360, 220, build(env, 'ios').osmTileUrl).tiles;
    expect(tilesOf({ MAP_OSM_TILE_URL: 'https://tiles.example.org/{z}/{x}/{y}.png' })[0]!.url).toMatch(/^https:\/\/tiles\.example\.org\//);
    expect(tilesOf({ MAP_OSM_TILE_URL: 'http://tiles.example.org/{z}/{x}/{y}.png' })[0]!.url).toMatch(/^https:\/\/tile\.openstreetmap\.org\//);
  });

  it('only the Google Maps surface uses a map SDK: screens depend on the abstraction', () => {
    const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '../../app/**/*.tsx', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    const users = Object.entries(sources)
      .filter(([, src]) => /from 'react-native-maps'/.test(src))
      .map(([file]) => file.replace(/^.*\//, ''));
    expect(users).toEqual(['google-surface.tsx']);
  });
});
