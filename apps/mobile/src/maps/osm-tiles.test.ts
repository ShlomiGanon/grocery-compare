import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, OSM_TILE_URL, project, TILE_SIZE, tileLayout, zoomFor } from './osm-tiles';

const TLV = { latitude: 32.08, longitude: 34.78 };

describe('OpenStreetMap tiles', () => {
  it('projects to Web Mercator world pixels', () => {
    expect(project({ latitude: 0, longitude: 0 }, 0)).toEqual({ x: 128, y: 128 });
    const nw = project({ latitude: 85.05112878, longitude: -180 }, 1);
    expect(nw.x).toBe(0);
    expect(nw.y).toBeCloseTo(0, 3);
    // Tel Aviv at zoom 12 is tile x 2443, y 1662 (the slippy-map formula: y = (1 − ln(tan φ + sec φ) / π) / 2 · 2^z = 1662.4)
    const p = project(TLV, 12);
    expect(Math.floor(p.x / TILE_SIZE)).toBe(2443);
    expect(Math.floor(p.y / TILE_SIZE)).toBe(1662);
  });

  it('picks the largest zoom that shows the whole region', () => {
    const r = { ...TLV, latitudeDelta: 0.06, longitudeDelta: 0.12 };
    const z = zoomFor(r, 360, 220);
    expect(z).toBe(12); // 0.12° of longitude is about 350 points at zoom 12
    // one zoom more would not fit the span in 360 points
    const w = (zz: number) => project({ ...TLV, longitude: TLV.longitude + 0.06 }, zz).x - project({ ...TLV, longitude: TLV.longitude - 0.06 }, zz).x;
    expect(w(z)).toBeLessThanOrEqual(360);
    expect(w(z + 1)).toBeGreaterThan(360);
    expect(zoomFor({ ...TLV, latitudeDelta: 1e-7, longitudeDelta: 1e-7 }, 360, 220)).toBe(MAX_ZOOM);
    expect(zoomFor({ ...TLV, latitudeDelta: 170, longitudeDelta: 360 }, 360, 220)).toBe(1);
  });

  it('covers the whole box with tiles, centred on the region', () => {
    const r = { ...TLV, latitudeDelta: 0.01, longitudeDelta: 0.01 };
    const l = tileLayout(r, 390, 220);
    const minLeft = Math.min(...l.tiles.map((t) => t.left));
    const minTop = Math.min(...l.tiles.map((t) => t.top));
    const maxRight = Math.max(...l.tiles.map((t) => t.left + TILE_SIZE));
    const maxBottom = Math.max(...l.tiles.map((t) => t.top + TILE_SIZE));
    expect(minLeft).toBeLessThanOrEqual(0);
    expect(minTop).toBeLessThanOrEqual(0);
    expect(maxRight).toBeGreaterThanOrEqual(390);
    expect(maxBottom).toBeGreaterThanOrEqual(220);
    expect(new Set(l.tiles.map((t) => t.key)).size).toBe(l.tiles.length);
    const centre = l.toBox(r);
    expect(centre.left).toBeCloseTo(195);
    expect(centre.top).toBeCloseTo(110);
    expect(l.tiles.every((t) => t.url.startsWith(`https://tile.openstreetmap.org/${l.zoom}/`) && t.url.endsWith('.png'))).toBe(true);
  });

  it('uses another tile server when given one', () => {
    const l = tileLayout({ ...TLV, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 100, 100, 'https://tiles.example.org/{z}/{x}/{y}@2x.png');
    expect(l.tiles[0]!.url).toMatch(/^https:\/\/tiles\.example\.org\/\d+\/\d+\/\d+@2x\.png$/);
    expect(OSM_TILE_URL).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  });

  it('wraps east and west across the date line, and leaves no tile above or below the world', () => {
    const l = tileLayout({ latitude: 0, longitude: 179.99, latitudeDelta: 170, longitudeDelta: 360 }, 512, 512);
    expect(l.zoom).toBe(1);
    for (const t of l.tiles) {
      const [, x, y] = t.url.match(/\/(\d+)\/(\d+)\/(\d+)\.png$/)!.slice(1).map(Number) as [number, number, number];
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(2);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(2);
    }
  });
});
