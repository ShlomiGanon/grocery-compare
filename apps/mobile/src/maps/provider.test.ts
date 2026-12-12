import { describe, expect, it } from 'vitest';
import { chooseMapProvider, DEFAULT_MAP_PROVIDER, MapProvider, regionAround, type MapEnvironment } from './provider';
import { GoogleMapsProvider, OpenStreetMapProvider } from './providers';
import { mapSettings } from './config';
import { OSM_TILE_URL, validTileTemplate } from './osm-tiles';

// the surfaces are React Native components; the classes only hold them, so a stand-in is enough here
const Dummy = () => null;
const providers = () => [new OpenStreetMapProvider(Dummy), new GoogleMapsProvider(Dummy)];
const env = (o: Partial<MapEnvironment> = {}): MapEnvironment => ({ platform: 'android', expoGo: false, googleKeys: { android: false, ios: false }, ...o });

describe('the map provider abstraction', () => {
  it('defaults to OpenStreetMap', () => {
    expect(DEFAULT_MAP_PROVIDER).toBe('osm');
    for (const wanted of [undefined, null, '', '  ', 'OSM']) {
      const r = chooseMapProvider(wanted, providers(), env());
      expect(r.provider.id).toBe('osm');
      expect(r.fallbackReason).toBeNull();
    }
  });

  it('uses Google Maps when it is chosen and this platform has a key', () => {
    expect(chooseMapProvider('google', providers(), env({ googleKeys: { android: true, ios: false } })).provider.id).toBe('google');
    expect(chooseMapProvider(' Google ', providers(), env({ platform: 'ios', googleKeys: { android: false, ios: true } })).provider.id).toBe('google');
  });

  it('falls back to OpenStreetMap, saying why, when Google Maps cannot draw here', () => {
    const cases: [MapEnvironment, RegExp][] = [
      [env(), /GOOGLE_MAPS_ANDROID_API_KEY/],
      [env({ platform: 'ios', googleKeys: { android: true, ios: false } }), /GOOGLE_MAPS_IOS_API_KEY/],
      [env({ platform: 'ios', expoGo: true, googleKeys: { android: true, ios: true } }), /Expo Go on iOS/],
      [env({ platform: 'web', googleKeys: { android: true, ios: true } }), /not offered on web/],
    ];
    for (const [e, why] of cases) {
      const r = chooseMapProvider('google', providers(), e);
      expect(r.provider.id).toBe('osm');
      expect(r.fallbackReason).toMatch(why);
      expect(r.fallbackReason).toMatch(/using OpenStreetMap/);
    }
  });

  it('treats an unknown provider as the default, saying so', () => {
    const r = chooseMapProvider('mapbox', providers(), env());
    expect(r.provider.id).toBe('osm');
    expect(r.fallbackReason).toBe('unknown map provider "mapbox"; using OpenStreetMap');
  });

  it('needs the OpenStreetMap provider registered', () => {
    expect(() => chooseMapProvider('osm', [new GoogleMapsProvider(Dummy)], env())).toThrow(/always registered/);
  });

  it('OpenStreetMap draws everywhere, without a key, with its licence notice', () => {
    const osm = new OpenStreetMapProvider(Dummy);
    for (const platform of ['ios', 'android', 'web']) for (const expoGo of [true, false]) expect(osm.availability()).toEqual({ ok: true });
    expect(osm.attribution).toBe('© OpenStreetMap contributors');
    expect(osm.Surface).toBe(Dummy);
  });

  it('a provider is a MapProvider: shared camera fitting and a lifecycle', () => {
    let disposed = 0;
    class Counting extends OpenStreetMapProvider {
      override dispose() {
        disposed++;
      }
    }
    const p: MapProvider = new Counting(Dummy);
    expect(p).toBeInstanceOf(MapProvider);
    const c = { latitude: 32.08, longitude: 34.78 };
    expect(p.regionAround(c, [{ latitude: 32.12, longitude: 34.86 }])).toEqual(regionAround(c, [{ latitude: 32.12, longitude: 34.86 }]));
    p.dispose();
    expect(disposed).toBe(1);
    expect(() => new GoogleMapsProvider(Dummy).dispose()).not.toThrow();
  });

  it('fits the camera around every point, with padding and a minimum span', () => {
    const r = regionAround({ latitude: 32.08, longitude: 34.78 }, [{ latitude: 32.12, longitude: 34.86 }]);
    expect(r.latitude).toBeCloseTo(32.1);
    expect(r.longitudeDelta).toBeCloseTo(0.12);
    expect(regionAround({ latitude: 1, longitude: 2 }, [])).toEqual({ latitude: 1, longitude: 2, latitudeDelta: 0.01, longitudeDelta: 0.01 });
  });
});

describe('the map settings', () => {
  it('reads the app config, with defaults for anything missing', () => {
    expect(mapSettings(undefined, 'ios', false)).toEqual({ wanted: null, env: { platform: 'ios', expoGo: false, googleKeys: { android: false, ios: false } }, osmTileUrl: OSM_TILE_URL });
    const s = mapSettings({ provider: 'google', googleKeys: { android: true }, osmTileUrl: 'https://tiles.example.org/{z}/{x}/{y}.png' }, 'android', true);
    expect(s).toEqual({ wanted: 'google', env: { platform: 'android', expoGo: true, googleKeys: { android: true, ios: false } }, osmTileUrl: 'https://tiles.example.org/{z}/{x}/{y}.png' });
  });

  it('only takes an https tile template with {z}, {x} and {y}', () => {
    expect(validTileTemplate('https://a.example/{z}/{x}/{y}.png')).toBe('https://a.example/{z}/{x}/{y}.png');
    for (const bad of [undefined, null, '', 'http://a.example/{z}/{x}/{y}.png', 'https://a.example/{z}/{x}.png', 'javascript:{z}{x}{y}']) expect(validTileTemplate(bad)).toBeNull();
    expect(mapSettings({ osmTileUrl: 'http://insecure/{z}/{x}/{y}' }, 'ios', false).osmTileUrl).toBe(OSM_TILE_URL);
  });
});
