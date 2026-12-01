'use client';

import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';
import type { CompareOption } from '@/lib/types';

interface Props {
  user: { lat: number; lng: number };
  options: CompareOption[];
}

export default function ResultsMap({ user, options }: Props) {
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
        L.divIcon({ className: '', html: `<div class="pin ${cls}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });

      const points: [number, number][] = [[user.lat, user.lng]];
      L.marker([user.lat, user.lng], { icon: pin('me', '●') }).addTo(map).bindPopup('המיקום שלך');
      for (const o of options) {
        const ll: [number, number] = [o.store.location.lat, o.store.location.lng];
        points.push(ll);
        L.marker(ll, { icon: pin('', String(o.rank)) })
          .addTo(map)
          .bindPopup(`${escapeHtml(o.store.chainName)} ${escapeHtml(o.store.name)}`);
      }
      if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
    })();
    return () => {
      disposed = true;
      map?.remove();
    };
  }, [user.lat, user.lng, options]);

  return <div ref={el} className="map" data-testid="results-map" />;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
