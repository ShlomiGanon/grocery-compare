import { readFileSync } from 'node:fs';
import { rankGroups } from '../src/providers/priceil/priceil-provider';
for (const [f, q] of [['groups_milk', 'חלב תנובה 3%'], ['groups_eggs', 'ביצים'], ['groups_bread', 'לחם אחיד']] as const) {
  const d = JSON.parse(readFileSync(`src/providers/priceil/fixtures/${f}.json`, 'utf8')).data;
  const all = [d.bestMatch, ...d.allOthers].filter(Boolean);
  console.log(q, 'total', d.total, 'returned', all.length);
  for (const g of rankGroups(q, all).slice(0, 6)) console.log('  ', g.id, g.name, '| barcodes', g.products.length, 'w', g.products.some((p: any) => p.isWeighted));
}
