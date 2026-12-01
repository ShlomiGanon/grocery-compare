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

export default function ResultsMap({ user, options, partial = [] }: Props) {
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let map: import('leaflet').Map | null = null;
    let disposed = false;
    (async () => {
      const L = (await import('leaflet')).default;
      if (disposed || !el.current) return;
      map = L.map(el.current).setView([user.lat, user.lng], 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);

      const pin = (cls: string, label: string) =>
        L.divIcon({ className: '', html: `<div class="pin ${cls}">${label}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });

      const points: [number, number][] = [[user.lat, user.lng]];
      L.marker([user.lat, user.lng], { icon: pin('me', '●'), title: 'המיקום שלך' }).addTo(map).bindPopup('המיקום שלך');
      const add = (o: CompareOption, cls: string, title: string) => {
        if (o.distanceKm === null) return; // no known location: never on the map
        const ll: [number, number] = [o.store.location.lat, o.store.location.lng];
        points.push(ll);
        L.marker(ll, { icon: pin(cls, String(o.rank)), title, zIndexOffset: cls ? -100 : 0 })
          .addTo(map!)
          .bindPopup(`${escapeHtml(o.store.chainName)} ${escapeHtml(o.store.name)}${cls ? ' — חסרים מוצרים' : ''}`);
      };
      for (const o of options) add(o, '', `${o.store.chainName} ${o.store.name}`);
      for (const o of partial) add(o, 'partial', `${o.store.chainName} ${o.store.name} — חסרים מוצרים`);
      if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
    })();
    return () => {
      disposed = true;
      map?.remove();
    };
  }, [user.lat, user.lng, options, partial]);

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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
