// Builds apps/api/src/providers/priceil/streets.json: the official street names of every Israeli locality, as
// { "<CBS locality code>": "street|street|..." }. Run by hand when the official list changes:  node apps/api/scripts/build-streets.mjs
//
// Source (public, no key): data.gov.il, CBS/Ministry of Interior list of streets in Israel (resource 9ad3862c-8391-4b2f-84a4-2d4c68625f4b).
// Used to place stores whose feed record has a street address but no city: a street name, confirmed by the store's postcode region or
// by the cities the same chain is in, picks the locality (see CityResolver in src/providers/priceil/cities.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UA = { 'user-agent': 'grocery-compare/0.1 (streets build script)' };
const RESOURCE = '9ad3862c-8391-4b2f-84a4-2d4c68625f4b';
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/providers/priceil/streets.json');

const records = [];
for (let offset = 0; ; offset += 32000) {
  const res = await (await fetch(`https://data.gov.il/api/3/action/datastore_search?resource_id=${RESOURCE}&limit=32000&offset=${offset}`, { headers: UA })).json();
  records.push(...res.result.records);
  if (!res.result.records.length || records.length >= res.result.total) break;
}

const byCode = new Map();
for (const r of records) {
  const code = String(Number(String(r['סמל_ישוב']).trim()));
  // street code 9000+ is the locality's own name used as an address ("אבו גוש"), not a street
  if (code === '0' || Number(r['סמל_רחוב']) >= 9000) continue;
  const name = String(r['שם_רחוב'] ?? '').replace(/\s+/g, ' ').trim();
  if (!name) continue;
  (byCode.get(code) ?? byCode.set(code, new Set()).get(code)).add(name);
}
const json = Object.fromEntries([...byCode].sort((a, b) => Number(a[0]) - Number(b[0])).map(([code, names]) => [code, [...names].sort().join('|')]));
fs.writeFileSync(out, JSON.stringify(json) + '\n');
console.log(`${records.length} records, ${byCode.size} localities, ${[...byCode.values()].reduce((n, s) => n + s.size, 0)} streets written to ${out}`);
