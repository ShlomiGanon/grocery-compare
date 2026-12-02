/**
 * In-page accessibility probes shared by scripts/targets.mjs and tests/accessibility.spec.ts. Each function runs inside the page
 * (page.evaluate), so each is self-contained.
 */

/**
 * Touch targets: every visible interactive element (in the open sheet, if one is open), and whether a tap anywhere in a circle of
 * `size` px centred on it reaches it. Hit-testing, not the box size: a hit area extended with padding or a pseudo-element counts,
 * a neighbour that takes part of the circle does not. The circle is the 44 px square's inscribed circle, so a rounded 44 px pill
 * passes.
 */
export function targetAudit(size) {
  const SEL = [
    'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary', '[role=button]', '[role=radio]', '[role=tab]',
    '[tabindex]:not([tabindex="-1"])', '.leaflet-interactive', '.leaflet-control a',
  ].join(',');
  const root = document.querySelector('dialog[open]') ?? document;
  const owns = (el, hit) => {
    if (!hit) return false;
    if (el === hit || el.contains(hit)) return true;
    // a label that activates the control (a checkbox in a row label)
    const label = hit.closest('label');
    return !!label && label.control === el;
  };
  const name = (el) =>
    (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || el.className || el.tagName)
      .toString().replace(/\s+/g, ' ').trim().slice(0, 40);
  const out = [];
  for (const el of root.querySelectorAll(SEL)) {
    const r0 = el.getBoundingClientRect();
    if (r0.width === 0 || r0.height === 0) continue;
    if (el.closest('[hidden], .sr-only')) continue;
    // off screen until focused, or a skip target (a heading or <main> with tabindex=-1); a control with tabindex=-1 (an unselected
    // segment, a map zoom button) is still a touch target and is checked
    if (el.matches('.skip-link') || (el.matches('[tabindex="-1"]') && !el.matches('a, button, input, select, textarea, summary, [role]'))) continue;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const rad = size / 2 - 1;
    const probes = [[0, 0], ...Array.from({ length: 16 }, (_, i) => [rad * Math.cos((i * Math.PI) / 8), rad * Math.sin((i * Math.PI) / 8)])];
    const missed = probes.filter(([dx, dy]) => !owns(el, document.elementFromPoint(cx + dx, cy + dy)));
    // text links inside a sentence are exempt in WCAG 2.5.8 (inline); they are reported, flagged, never silently skipped
    const p = el.closest('p, li, td');
    const inline = el.tagName === 'A' && !!p && getComputedStyle(el).display === 'inline' && p.textContent.trim() !== el.textContent.trim();
    out.push({
      el: `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} "${name(el)}"`,
      box: `${Math.round(r.width)}×${Math.round(r.height)}`,
      ok: missed.length === 0,
      missed: missed.length,
      inline,
      disabled: !!el.disabled,
    });
  }
  return out;
}

/**
 * The focused element's focus ring: style, width, and its contrast against what is behind it (WCAG 1.4.11, ≥ 3:1). A ring drawn
 * inside the control (negative offset) is measured against the control's own background, otherwise against its parent's.
 */
export function focusRing() {
  const el = document.activeElement;
  // nextjs-portal: Next's dev-tools overlay (development only, not part of the app)
  if (!el || el === document.body || el === document.documentElement || el.tagName === 'NEXTJS-PORTAL') return null;
  const rgb = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean);
      return [Number(r), Number(g), Number(b), Number(a)];
    }
    const s = c.match(/color\(srgb ([^)]+)\)/);
    if (s) {
      const [r, g, b, , a] = s[1].split(/[ /]+/).filter(Boolean);
      return [Number(r) * 255, Number(g) * 255, Number(b) * 255, a === undefined ? 1 : Number(a)];
    }
    return [0, 0, 0, 0];
  };
  const bgOf = (n) => {
    for (let x = n; x; x = x.parentElement) {
      const c = rgb(getComputedStyle(x).backgroundColor);
      if (c[3] > 0.5) return c;
    }
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    return dark ? [0, 0, 0, 1] : [255, 255, 255, 1];
  };
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const cs = getComputedStyle(el);
  const ring = rgb(cs.outlineColor);
  const inside = parseFloat(cs.outlineOffset) < 0;
  const bg = bgOf(inside ? el : el.parentElement);
  const [hi, lo] = [lum(ring), lum(bg)].sort((a, b) => b - a);
  const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 40);
  return {
    el: `${el.tagName.toLowerCase()} "${name}"`,
    style: cs.outlineStyle,
    width: parseFloat(cs.outlineWidth),
    ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
    inMap: !!el.closest('.map'),
    inDialog: !!el.closest('dialog[open]'),
  };
}

/** contrast between two CSS colours as the page computes them (custom properties resolved): WCAG 2 ratio */
export function contrastOf({ fg: fgVar, bg: bgVar, scope: scopeSelector }) {
  const scope = (scopeSelector && document.querySelector(scopeSelector)) || document.body;
  const probe = (v) => {
    const d = document.createElement('div');
    d.style.color = `var(${v})`;
    scope.appendChild(d);
    const c = getComputedStyle(d).color;
    d.remove();
    const m = c.match(/rgba?\(([^)]+)\)/);
    return m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  };
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [hi, lo] = [lum(probe(fgVar)), lum(probe(bgVar))].sort((a, b) => b - a);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
