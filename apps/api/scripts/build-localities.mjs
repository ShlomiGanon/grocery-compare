// Builds apps/api/src/providers/priceil/localities.json: every Israeli locality (CBS "סמל יישוב" code + official Hebrew name) with
// the coordinates of its centre. Run by hand when the official list changes:  node apps/api/scripts/build-localities.mjs
//
// Sources (both public, no key):
//   names: data.gov.il, CBS list of localities (resource 5c78e9fa-c2e2-4771-93ff-7f400a12f7ba)
//   centre coordinates: Wikidata, items with "Israeli CBS municipal ID" (P3466) and "coordinate location" (P625)
// The price feeds use the same CBS codes for their numeric city values ("7100" = אשקלון), and the coordinates replace free-text
// city geocoding, which put towns on same-named streets (e.g. "אבן יהודה", "מעלות" and "אריאל" in Jerusalem).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UA = { 'user-agent': 'grocery-compare/0.1 (localities build script)' };
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/providers/priceil/localities.json');

const cbs = await (await fetch('https://data.gov.il/api/3/action/datastore_search?resource_id=5c78e9fa-c2e2-4771-93ff-7f400a12f7ba&limit=5000', { headers: UA })).json();
const records = cbs.result.records;

const sparql = 'SELECT ?code ?coord WHERE { ?item wdt:P3466 ?code. ?item wdt:P625 ?coord. }';
const wd = await (await fetch('https://query.wikidata.org/sparql?' + new URLSearchParams({ query: sparql, format: 'json' }), { headers: { ...UA, accept: 'application/sparql-results+json' } })).json();
const coords = new Map();
for (const b of wd.results.bindings) {
  const code = String(Number(b.code.value));
  const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
  if (m && !coords.has(code)) coords.set(code, { lat: Math.round(+m[2] * 1e5) / 1e5, lng: Math.round(+m[1] * 1e5) / 1e5 });
}

const localities = records
  .map((r) => {
    const code = String(Number(String(r['סמל_ישוב']).trim()));
    const c = coords.get(code);
    return { code, name: String(r['שם_ישוב']).replace(/\s+/g, ' ').trim(), lat: c?.lat ?? null, lng: c?.lng ?? null };
  })
  .filter((l) => l.code !== '0' && l.name && l.name !== 'לא רשום')
  .sort((a, b) => Number(a.code) - Number(b.code));

fs.writeFileSync(out, JSON.stringify(localities) + '\n');
console.log(`${localities.length} localities written (${localities.filter((l) => l.lat !== null).length} with coordinates) to ${out}`);
