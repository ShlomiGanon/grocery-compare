'use client';

import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';
import type { CompareOption } from '@/lib/types';

interface Props {
  user: { lat: number; lng: number };
  /** full-basket stores: filled pins with their rank (the recommendations) */
  options: CompareOption[];
  /** stores with missing items: hollow grey pins, so they never look like a recommendation */
  partial?: CompareOption[];
}

type Leaflet = typeof import('leaflet');

/**
 * The map is created once per user position; a new result only replaces the markers (a layer group) and refits the view, so
 * re-ranking or a new comparison does not rebuild the map (that rebuild was the longest frame of a re-rank).
 */
export default function ResultsMap({ user, options, partial = [] }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const lib = useRef<{ L: Leaflet; map: import('leaflet').Map; layer: import('leaflet').LayerGroup } | null>(null);
  const latest = useRef({ options, partial });
  latest.current = { options, partial };

  // the map itself: once per user position, started when the browser is idle so it does not compete with the list's entrance
  useEffect(() => {
    let disposed = false;
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 600 }) : setTimeout(cb, 300);
    idle(async () => {
      const L = (await import('leaflet')).default;
      if (disposed || !el.current) return;
      const map = L.map(el.current).setView([user.lat, user.lng], 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);
      L.marker([user.lat, user.lng], { icon: pin(L, 'me', '●'), title: 'המיקום שלך' }).addTo(map).bindPopup('המיקום שלך');
      lib.current = { L, map, layer: L.layerGroup().addTo(map) };
      draw();
    });
    return () => {
      disposed = true;
      lib.current?.map.remove();
      lib.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.lat, user.lng]);

  // the markers: on every new result
  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, partial]);

  function draw() {
    if (!lib.current) return;
    const { L, map, layer } = lib.current;
    const { options, partial } = latest.current;
    layer.clearLayers();
    const points: [number, number][] = [[user.lat, user.lng]];
    const add = (o: CompareOption, cls: string, title: string) => {
      if (o.distanceKm === null) return; // no known location: never on the map
      const ll: [number, number] = [o.store.location.lat, o.store.location.lng];
      points.push(ll);
      // partial stores: drawn only (not tappable, not a keyboard stop, under the filled pins); the list below names them
      const m = L.marker(ll, { icon: pin(L, cls, String(o.rank)), title, zIndexOffset: cls ? -100 : 0, interactive: !cls, keyboard: !cls });
      if (!cls) m.bindPopup(`${escapeHtml(o.store.chainName)} ${escapeHtml(o.store.name)}`);
      layer.addLayer(m);
    };
    for (const o of options) add(o, '', `${o.store.chainName} ${o.store.name}`);
    for (const o of partial) add(o, 'partial', `${o.store.chainName} ${o.store.name} — חסרים מוצרים`);
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], animate: false });
  }

  return (
    <>
      <div ref={el} className="map" data-testid="results-map" role="region" aria-label="מפת החנויות" style={partial.length ? { marginBottom: 8 } : undefined} />
      {partial.length > 0 && (
        <p className="muted map-legend" data-testid="map-legend">
          <span className="legend-pin" aria-hidden="true" /> סל מלא · <span className="legend-pin partial" aria-hidden="true" /> חסרים מוצרים
        </p>
      )}
    </>
  );
}

function pin(L: Leaflet, cls: string, label: string) {
  return L.divIcon({ className: '', html: `<div class="pin ${cls}">${label}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
