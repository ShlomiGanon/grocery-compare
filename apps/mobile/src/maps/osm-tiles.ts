import type { LatLng, MapRegion } from './provider';

/**
 * OpenStreetMap as a still picture (D-49): the slippy-map tiles (Web Mercator, 256 px squares) that cover a box of `width` × `height`
 * points around the region's centre, at the largest zoom that shows the whole region, and where a point falls in the box. No SDK, no
 * key; React Native draws the tiles as images. Pure, so it is tested with vitest.
 */
export const TILE_SIZE = 256;
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
/** tile.openstreetmap.org serves zoom 0–19 */
export const MAX_ZOOM = 19;

/** a tile URL template: https, with {z}, {x} and {y}; anything else is refused (the caller falls back to OpenStreetMap's own) */
export function validTileTemplate(t: string | null | undefined): string | null {
  const v = t?.trim();
  if (!v || !v.startsWith('https://') || !['{z}', '{x}', '{y}'].every((k) => v.includes(k))) return null;
  return v;
}

/** world pixel coordinates of a point at zoom `z` (0,0 = north-west corner of the world) */
export function project(p: LatLng, z: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** z;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, p.latitude));
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((p.longitude + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}

/** the largest zoom at which the region's span fits in the box (at least 1, at most MAX_ZOOM) */
export function zoomFor(region: MapRegion, width: number, height: number, maxZoom = MAX_ZOOM): number {
  for (let z = maxZoom; z > 1; z--) {
    const west = project({ latitude: region.latitude, longitude: region.longitude - region.longitudeDelta / 2 }, z);
    const east = project({ latitude: region.latitude, longitude: region.longitude + region.longitudeDelta / 2 }, z);
    const north = project({ latitude: region.latitude + region.latitudeDelta / 2, longitude: region.longitude }, z);
    const south = project({ latitude: region.latitude - region.latitudeDelta / 2, longitude: region.longitude }, z);
    if (east.x - west.x <= width && south.y - north.y <= height) return z;
  }
  return 1;
}

export interface Tile {
  key: string;
  url: string;
  /** the tile's top-left corner in the box, in points */
  left: number;
  top: number;
}

export interface TileLayout {
  zoom: number;
  tiles: Tile[];
  /** where a point falls in the box, in points (may be outside it) */
  toBox(p: LatLng): { left: number; top: number };
}

export function tileLayout(region: MapRegion, width: number, height: number, template = OSM_TILE_URL): TileLayout {
  const z = zoomFor(region, width, height);
  const n = 2 ** z;
  const c = project(region, z);
  const ox = c.x - width / 2;
  const oy = c.y - height / 2;
  const tiles: Tile[] = [];
  for (let ty = Math.floor(oy / TILE_SIZE); ty <= Math.floor((oy + height - 1) / TILE_SIZE); ty++) {
    if (ty < 0 || ty >= n) continue; // above or below the world: the box's background shows
    for (let tx = Math.floor(ox / TILE_SIZE); tx <= Math.floor((ox + width - 1) / TILE_SIZE); tx++) {
      const x = ((tx % n) + n) % n; // the world repeats east and west
      tiles.push({ key: `${z}/${tx}/${ty}`, url: template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(ty)), left: tx * TILE_SIZE - ox, top: ty * TILE_SIZE - oy });
    }
  }
  return {
    zoom: z,
    tiles,
    toBox(p) {
      const q = project(p, z);
      return { left: q.x - ox, top: q.y - oy };
    },
  };
}
