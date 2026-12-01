// Records the real PriceIL stores for a few cities (GET /stores?city=...) as a fixture for the city tests: 4 requests.
import { writeFileSync } from 'node:fs';
const B = 'https://api.priceil.dev';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
for (const city of ['אשקלון', 'ירושלים', 'רחובות', 'שדרות']) {
  for (let a = 0; a < 4; a++) {
    try {
      const u = new URL('/stores', B);
      u.searchParams.set('city', city);
      u.searchParams.set('limit', '1000');
      const j = await (await fetch(u)).json();
      out[city] = j.data.items;
      console.log(city, j.data.total);
      break;
    } catch { await sleep(1500); }
  }
  await sleep(1500);
}
writeFileSync(new URL('../src/providers/priceil/fixtures/stores_by_city.json', import.meta.url), JSON.stringify(out));
