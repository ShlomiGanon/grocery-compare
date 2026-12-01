// Records a SMALL set of real PriceIL responses into src/providers/priceil/fixtures (stays far below the free
// tier of 20 requests / 60 s: one request every 3.3 s). Usage: node scripts/record-priceil-fixtures.mjs groups
import { writeFileSync } from 'node:fs';
import { call } from './priceil-explore.mjs';

const dir = new URL('../src/providers/priceil/fixtures/', import.meta.url);
const save = (name, json) => writeFileSync(new URL(name, dir), JSON.stringify(json, null, 1));
const step = process.argv[2];

if (step === 'groups') {
  for (const [file, q] of [['groups_milk.json', 'חלב תנובה 3%'], ['groups_eggs.json', 'ביצים'], ['groups_bread.json', 'לחם אחיד']]) {
    const { status, json } = await call('/products/groups', { query: { q, limit: 40 } });
    console.log(file, status, json.data?.total);
    save(file, json);
  }
}
if (step === 'basket') {
  // usage: node scripts/record-priceil-fixtures.mjs basket <groupId,groupId,...> <storeId,storeId>
  const groupIds = process.argv[3].split(',').map(Number);
  if (process.argv[5] !== 'totals-only') {
    const compare = await call('/basket/compare', { body: { groupIds } });
    console.log('compare', compare.status, compare.json.data?.length, 'stores');
    save('basket_compare.json', compare.json);
  }
  for (const storeId of process.argv[4].split(',').map(Number)) {
    const t = await call('/basket/total', { body: { storeId, groupIds } });
    console.log('total', storeId, t.status);
    save(`basket_total_${storeId}.json`, t.json);
  }
}
