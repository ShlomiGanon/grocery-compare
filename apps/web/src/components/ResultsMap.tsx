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
 * Accessibility (Phase 8): the map repeats what the list says (where the full-basket stores are), so it is a picture for the eye and
 * the mouse only. It sits before the list on screen, so to keep the keyboard and the screen reader on the list it is aria-hidden and
 * none of its parts is a tab stop (no map focus, markers and zoom buttons tabindex=-1); a one-line text summary takes its place for a
 * screen reader. The pins are pictures too, numbered with the rank of their row in the list (pins of nearby stores overlap, so as
 * tap targets they took each other's taps, and their popup only repeated the store's name, which the list already gives). What
 * stays tappable is 44 px: the zoom buttons and the attribution link.
 *
 * The map is created once per user position; a new result only replaces the markers (a layer group) and refits the view, so
 * re-ranking or a new comparison does not rebuild the map (that rebuild was the longest frame of a re-rank).
 */
export default function ResultsMap({ user, options, partial = [] }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const lib = useRef<{ L: Leaflet; map: import('leaflet').Map; layer: import('leaflet').LayerGroup } | null>(null);
  const latest = useRef({ options, partial });
  latest.current = { options, partial };

  // the map itself: once per user position, started only after the list's entrance has finished and the browser is idle. Phase 9:
  // with only an idle callback (600 ms timeout) Leaflet's first evaluation (~650 ms on a 4x-slowed phone) landed in the middle of the
  // list's entrance; the map's box is reserved, so starting it later moves nothing on the page.
  useEffect(() => {
    let disposed = false;
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 600 }) : setTimeout(cb, 300);
    const entrance = () =>
      Promise.race([
        Promise.all(
          document.getAnimations().filter((a) => a instanceof CSSAnimation && a.animationName === 'enter').map((a) => a.finished.catch(() => undefined)),
        ),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    // two frames: the list of this render is painted and its entrance animations have started
    const afterPaint = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    void afterPaint().then(entrance).then(() => !disposed && idle(start));
    async function start() {
      const L = (await import('leaflet')).default;
      if (disposed || !el.current) return;
      const map = L.map(el.current, { keyboard: false }).setView([user.lat, user.lng], 13);
      // the licence's attribution only (no "Leaflet" prefix link: one link, one 44 px target)
      map.attributionControl.setPrefix(false);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '<span lang="en" dir="ltr">&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</span>',
        maxZoom: 19,
      }).addTo(map);
      L.marker([user.lat, user.lng], { icon: pin(L, 'me', '●'), interactive: false, keyboard: false }).addTo(map);
      lib.current = { L, map, layer: L.layerGroup().addTo(map) };
      draw();
    }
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
    const add = (o: CompareOption, cls: string) => {
      if (o.distanceKm === null) return; // no known location: never on the map
      const ll: [number, number] = [o.store.location.lat, o.store.location.lng];
      points.push(ll);
      // partial stores under the filled pins; the list below names every store
      layer.addLayer(L.marker(ll, { icon: pin(L, cls, String(o.rank)), zIndexOffset: cls ? -100 : 0, interactive: false, keyboard: false }));
    };
    for (const o of options) add(o, '');
    for (const o of partial) add(o, 'partial');
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], animate: false });
    untab();
  }

  /** nothing inside the (aria-hidden) map is a tab stop */
  function untab() {
    el.current?.querySelectorAll('a, button, [tabindex]').forEach((n) => n.setAttribute('tabindex', '-1'));
  }

  const shown = options.filter((o) => o.distanceKm !== null).length;

  return (
    <>
      <p className="sr-only" data-testid="map-summary">
        מפה: המיקום שלך ו-{shown} החנויות עם כל הסל{partial.length ? `, ועוד ${partial.length} חנויות שחסרים בהן מוצרים` : ''}. פרטי כל חנות ברשימה שאחרי המפה.
      </p>
      <div ref={el} className="map" data-testid="results-map" aria-hidden="true" style={partial.length ? { marginBottom: 8 } : undefined} />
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
