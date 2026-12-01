import { readFileSync } from 'node:fs';
import { CityResolver, cityKey } from '../src/providers/priceil/cities';

// Dev helper: how well does the city resolver do on a dump of the live PriceIL stores? usage: tsx scripts/city-eval.ts stores.json
const all = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Array<{ city?: string; storeName?: string; address?: string }>;
const r = new CityResolver(all);
const old = all.filter((s) => s.city && !/^\d+$/.test(s.city) && s.city !== 'unknown').length;
const resolved = all.filter((s) => r.resolve(s)).length;
console.log(`stores ${all.length}: usable city field before ${old}, resolved city after ${resolved}; distinct cities ${new Set(all.map((s) => r.resolve(s)).filter(Boolean)).size}; locality codes learned ${r.learnedCodes.size}`);
console.log('codes:', [...r.learnedCodes].slice(0, 12).map(([c, n]) => `${c}=${n}`).join(' '));
for (const c of ['אשקלון', 'ירושלים', 'רחובות', 'שדרות', 'פתח תקוה', 'באר שבע']) {
  const k = cityKey(c);
  const mine = all.filter((s) => cityKey(r.resolve(s)) === k).length;
  const rawField = all.filter((s) => cityKey(s.city) === k).length;
  console.log(`${c}: resolved ${mine} (city field alone: ${rawField})`);
}
const unresolved = all.filter((s) => !r.resolve(s));
console.log('unresolved', unresolved.length, 'e.g.', unresolved.slice(0, 4).map((s) => `${s.city}|${s.storeName}|${s.address}`).join(' ;; '));
