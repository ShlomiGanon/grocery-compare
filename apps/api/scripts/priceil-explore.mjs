// Dev helper: explore the live PriceIL API (rate-limited to stay under the free tier).
const B = 'https://api.priceil.dev';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
export async function call(path, { query, body } = {}) {
  if (n++) await sleep(3300);
  const url = new URL(path, B);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
  for (let a = 0; ; a++) {
    try {
      const res = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
      return { status: res.status, json: await res.json() };
    } catch (e) {
      if (a >= 3) throw e;
      await sleep(2000 * (a + 1));
    }
  }
}
if (process.argv[1].endsWith('priceil-explore.mjs')) {
  for (const q of process.argv.slice(2)) {
    const { status, json } = await call('/products/groups', { query: { q, limit: 12 } });
    console.log(`Q=${q} status=${status} total=${json.data?.total}`);
    for (const g of [json.data?.bestMatch, ...(json.data?.allOthers ?? [])].filter(Boolean))
      console.log(`  ${g.id} | ${g.name} | barcodes=${g.products.length} weighted=${g.products.some((p) => p.isWeighted)} qty=${g.products[0]?.quantity} ${g.products[0]?.unitQty ?? ''}`);
  }
}
