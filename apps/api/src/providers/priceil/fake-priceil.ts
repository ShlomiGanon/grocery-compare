import { readFileSync } from 'node:fs';

/** Loads a recorded real PriceIL response (envelope included). */
export const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as { success: true; data: any; timestamp: string };

export const envelope = (data: unknown) => ({ success: true, data, timestamp: '2026-11-10T13:00:00.000Z' });
export const errorEnvelope = (statusCode: number, message: string) => ({ success: false, statusCode, message, timestamp: '2026-11-10T13:00:00.000Z' });

export interface RecordedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  body: any;
  headers: Record<string, string>;
}

/**
 * A fake PriceIL server for tests: serves the recorded fixtures (or custom handlers) and records every request.
 * Nothing here touches the network.
 */
export function fakePriceIl(handlers: Array<(c: RecordedCall) => { status?: number; json: unknown; headers?: Record<string, string>; /** answer this late (time-budget tests) */ delayMs?: number } | undefined> = []) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
    };
    calls.push(call);
    for (const h of handlers) {
      const r = h(call);
      if (r?.delayMs) await new Promise((done) => setTimeout(done, r.delayMs));
      if (r) return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...r.headers } });
    }
    const r = defaultRoutes(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, calls, count: (method?: string, pathPrefix?: string) => calls.filter((c) => (!method || c.method === method) && (!pathPrefix || c.path.startsWith(pathPrefix))).length };
}

const GROUP_FIXTURES: Array<[RegExp, string]> = [
  [/חלב/, 'groups_milk.json'],
  [/ביצים/, 'groups_eggs.json'],
  [/לחם/, 'groups_bread.json'],
];

function defaultRoutes(c: RecordedCall): { status?: number; json: unknown } {
  if (c.method === 'GET' && c.path === '/stores/chains') return { json: fixture('chains.json') };
  if (c.method === 'GET' && c.path === '/stores') return { json: fixture('stores_page.json') };
  if (c.method === 'GET' && c.path === '/products/groups') {
    const hit = GROUP_FIXTURES.find(([re]) => re.test(c.query.q ?? ''));
    return hit ? { json: fixture(hit[1]) } : { json: envelope({ bestMatch: null, allOthers: [], total: 0, page: 1, limit: Number(c.query.limit ?? 20) }) };
  }
  if (c.method === 'POST' && c.path === '/basket/compare') return { json: fixture('basket_compare.json') };
  if (c.method === 'POST' && c.path === '/basket/total') {
    try {
      return { json: fixture(`basket_total_${c.body.storeId}.json`) };
    } catch {
      return { status: 404, json: errorEnvelope(404, 'Store not found') };
    }
  }
  return { status: 404, json: errorEnvelope(404, 'Not found') };
}
