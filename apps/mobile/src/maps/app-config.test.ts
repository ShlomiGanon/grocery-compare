import { afterEach, describe, expect, it } from 'vitest';
import appConfig from '../../app.config';

const KEYS = ['MAP_PROVIDER', 'GOOGLE_MAPS_ANDROID_API_KEY', 'GOOGLE_MAPS_IOS_API_KEY', 'MAP_OSM_TILE_URL'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const base = { name: 'Grocery Compare', slug: 'grocery-compare', extra: { supportsRTL: true, forcesRTL: true }, plugins: ['expo-router'] };
const run = (env: Partial<Record<(typeof KEYS)[number], string>>) => {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
  return appConfig({ config: structuredClone(base) } as never);
};

afterEach(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k];
  else process.env[k] = saved[k];
});

describe('app.config.ts: the map settings of a build', () => {
  it('chooses OpenStreetMap and adds no Google Maps plugin when nothing is set', () => {
    const c = run({});
    expect((c as { mods?: object }).mods).toBeUndefined();
    expect(c.extra?.maps).toEqual({ provider: 'osm', googleKeys: { android: false, ios: false }});
    expect(c.plugins).toEqual(['expo-router']);
    expect(c.extra?.forcesRTL).toBe(true);
  });

  // what Expo removes before embedding the config in the app (@expo/config getConfig, isPublicConfig): mods and _internal
  const publicPart = (c: object) => {
    const { mods: _m, _internal: _i, ...rest } = c as Record<string, unknown>;
    return JSON.stringify(rest);
  };

  it('puts the keys into the native build only (prebuild mods), and tells the app just that they are there', () => {
    const c = run({ MAP_PROVIDER: 'google', GOOGLE_MAPS_ANDROID_API_KEY: 'test-android-key', GOOGLE_MAPS_IOS_API_KEY: ' test-ios-key ' });
    expect(c.plugins).toEqual(['expo-router']); // not listed: `plugins` is public
    expect(Object.keys((c as { mods?: object }).mods ?? {}).sort()).toEqual(['android', 'ios']);
    expect(c.extra?.maps).toEqual({ provider: 'google', googleKeys: { android: true, ios: true } });
    expect(publicPart(c)).not.toMatch(/test-(android|ios)-key/);
  });

  it('configures one platform at a time, and ignores blank keys', () => {
    const c = run({ MAP_PROVIDER: 'google', GOOGLE_MAPS_ANDROID_API_KEY: 'test-android-key', GOOGLE_MAPS_IOS_API_KEY: '  ' });
    expect(c.extra?.maps).toMatchObject({ googleKeys: { android: true, ios: false } });
    expect(publicPart(c)).not.toMatch(/test-android-key/);
  });

  it('passes a tile server through for the app to check', () => {
    expect(run({ MAP_OSM_TILE_URL: 'https://tiles.example.org/{z}/{x}/{y}.png' }).extra?.maps).toMatchObject({ osmTileUrl: 'https://tiles.example.org/{z}/{x}/{y}.png' });
  });
});
