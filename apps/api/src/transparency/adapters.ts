/**
 * One adapter per chain for its official price-transparency portal (docs/TRANSPARENCY_NOTES.md §1), behind one interface:
 * listFiles (the newest file of a kind for given stores, every one published after a time for the hourly deltas, or the Stores
 * file) and download (the file's bytes, kept in memory only; the caller hashes them and streams them through the parser). Only the
 * portals' own file lists and the published files are requested; nothing else on the chains' websites. Layer 1 of Phase 11
 * (docs/PHASE11_LAYER1_DESIGN.md, section 3) widens it with the Price and Promo kinds, what each chain publishes, and an optional
 * per-chain fix-up of parsed price items.
 */
import type { PriceRecord } from '../prices/files/price-record';


export type ChainKey = 'shufersal' | 'rami_levy' | 'carrefour' | 'victory';
/**
 * PromoFull feeds the daily promotions ingest; PriceFull (a branch's whole price list) and Price (the items whose price changed since
 * the last file) are the regular-price source of Phase 11; Promo (promotion changes) is listed for completeness and not read yet.
 */
export type FileKind = 'PriceFull' | 'Price' | 'PromoFull' | 'Promo' | 'Stores';

/** what a chain publishes and how often; drives the price-file scheduler (design note, sections 3 and 4) */
export interface AdapterCapabilities {
  kinds: readonly FileKind[];
  /** 'hourly': Price files between the full files (Rami Levy, Victory); 'none': only the daily PriceFull is used */
  priceDeltas: 'none' | 'hourly';
}

export interface ListOptions {
  /** every file of the kind published after this time, oldest first, instead of only the newest per store (the hourly deltas) */
  since?: Date;
}

export interface RemoteFile {
  chainId: string;
  kind: FileKind;
  name: string;
  url: string;
  /** the chain's store number (no leading zeros); null for the Stores file */
  fileStoreId: string | null;
  /** from the file name (Israel time) */
  publishedAt: Date;
}

export interface ChainAdapter {
  key: ChainKey;
  chainId: string;
  capabilities: AdapterCapabilities;
  /** the newest file of this kind for each of these stores, every one after `since`, or the newest Stores file */
  listFiles(kind: FileKind, fileStoreIds?: string[], opts?: ListOptions): Promise<RemoteFile[]>;
  download(file: RemoteFile): Promise<Uint8Array>;
  /** chain-specific fixes applied to each parsed price item before validation (units, weighted flags, code padding); none = as parsed */
  normalizeItem?(item: PriceRecord): PriceRecord;
}

/** what every chain publishes; only the hourly price deltas differ (design note, section 3) */
const KINDS: readonly FileKind[] = ['PriceFull', 'Price', 'PromoFull', 'Promo', 'Stores'];
export const CAPABILITIES: Record<ChainKey, AdapterCapabilities> = {
  shufersal: { kinds: KINDS, priceDeltas: 'none' },
  rami_levy: { kinds: KINDS, priceDeltas: 'hourly' },
  carrefour: { kinds: KINDS, priceDeltas: 'none' },
  victory: { kinds: KINDS, priceDeltas: 'hourly' },
};

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: 'follow' | 'manual' }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null; getSetCookie?(): string[] };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface AdapterOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  /** files larger than this are refused (a PromoFull is 100-300 kB compressed) */
  maxBytes?: number;
}

export const CHAIN_IDS: Record<ChainKey, string> = {
  shufersal: '7290027600007',
  rami_levy: '7290058140886',
  carrefour: '7290055700007',
  victory: '7290696200003',
};

const UA = 'Mozilla/5.0 (compatible; grocery-compare price-transparency reader)';

/** Israel local time → UTC (the file names carry local time) */
export function israelTime(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(guess))
    .reduce<Record<string, number>>((o, p) => (p.type !== 'literal' ? ((o[p.type] = Number(p.value)), o) : o), {});
  const asLocal = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(guess - (asLocal - guess));
}

const NAME = /^(PromoFull|Stores|PriceFull|Promo|Price)(\d{13})-(\d{3})-(?:(\d{3,4})-)?(\d{8})-?(\d{4,6})?/i;

/** "PromoFull7290027600007-001-001-20261206-030000.gz" → its parts; null when it is not a transparency file name */
export function parseFileName(name: string): { kind: string; chainId: string; fileStoreId: string | null; publishedAt: Date } | null {
  const m = NAME.exec(name.split('/').pop() ?? '');
  if (!m) return null;
  const [, kind, chainId, , store, date, time = '0000'] = m;
  const t = time.padEnd(6, '0');
  const publishedAt = israelTime(+date.slice(0, 4), +date.slice(4, 6), +date.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6));
  return { kind, chainId, fileStoreId: store ? String(Number(store)) : null, publishedAt };
}

/** every file of this kind among `entries` (for these stores, when given), as RemoteFile, in list order */
function filesOf(chainId: string, kind: FileKind, entries: Array<{ name: string; url: string }>, fileStoreIds?: string[]): RemoteFile[] {
  const want = fileStoreIds ? new Set(fileStoreIds.map((s) => String(Number(s)))) : null;
  const out: RemoteFile[] = [];
  for (const e of entries) {
    const p = parseFileName(e.name);
    if (!p || p.chainId !== chainId || p.kind.toLowerCase() !== kind.toLowerCase()) continue;
    if (kind !== 'Stores' && (!p.fileStoreId || (want && !want.has(p.fileStoreId)))) continue;
    out.push({ chainId, kind, name: e.name.split('/').pop()!, url: e.url, fileStoreId: kind === 'Stores' ? null : p.fileStoreId, publishedAt: p.publishedAt });
  }
  return out;
}

/** the newest file per store among `entries` (PromoFull, PriceFull, …), or the newest one (Stores) */
export function newest(chainId: string, kind: FileKind, entries: Array<{ name: string; url: string }>, fileStoreIds?: string[]): RemoteFile[] {
  const best = new Map<string, RemoteFile>();
  for (const f of filesOf(chainId, kind, entries, fileStoreIds)) {
    const key = f.fileStoreId ?? 'stores';
    const cur = best.get(key);
    if (!cur || f.publishedAt > cur.publishedAt) best.set(key, f);
  }
  return [...best.values()];
}

/** every file of this kind for these stores published after `since`, oldest first (ties by name), each name once */
export function publishedAfter(chainId: string, kind: FileKind, entries: Array<{ name: string; url: string }>, since: Date, fileStoreIds?: string[]): RemoteFile[] {
  const seen = new Set<string>();
  return filesOf(chainId, kind, entries, fileStoreIds)
    .filter((f) => f.publishedAt > since && !seen.has(f.name) && seen.add(f.name))
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime() || a.name.localeCompare(b.name));
}

/** newest per store, or everything after `since` */
const pick = (chainId: string, kind: FileKind, entries: Array<{ name: string; url: string }>, fileStoreIds: string[] | undefined, opts: ListOptions | undefined) =>
  opts?.since ? publishedAfter(chainId, kind, entries, opts.since, fileStoreIds) : newest(chainId, kind, entries, fileStoreIds);

abstract class BaseAdapter implements ChainAdapter {
  abstract key: ChainKey;
  abstract chainId: string;
  get capabilities(): AdapterCapabilities {
    return CAPABILITIES[this.key];
  }
  protected f: FetchLike;
  protected timeoutMs: number;
  protected maxBytes: number;
  constructor(o: AdapterOptions = {}) {
    this.f = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = o.timeoutMs ?? 60_000;
    this.maxBytes = o.maxBytes ?? 20_000_000;
  }
  abstract listFiles(kind: FileKind, fileStoreIds?: string[], opts?: ListOptions): Promise<RemoteFile[]>;

  protected async get(url: string, init: Parameters<FetchLike>[1] = {}) {
    const res = await this.f(url, { ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(this.timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res;
  }
  protected async text(url: string, init?: Parameters<FetchLike>[1]) {
    return (await this.get(url, init)).text();
  }
  async download(file: RemoteFile): Promise<Uint8Array> {
    const res = await this.get(file.url, this.downloadInit());
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length > this.maxBytes) throw new Error(`${file.name}: ${b.length} bytes, more than the ${this.maxBytes} allowed`);
    if (!b.length) throw new Error(`${file.name}: empty download`);
    return b;
  }
  protected downloadInit(): Parameters<FetchLike>[1] {
    return {};
  }
}

const unescapeHtml = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** the portal's category per kind (catID) */
const SHUFERSAL_CATEGORY: Record<FileKind, number> = { Price: 1, PriceFull: 2, Promo: 3, PromoFull: 4, Stores: 5 };

/**
 * prices.shufersal.co.il: an HTML table per category (1 = Price, 2 = PriceFull, 3 = Promo, 4 = PromoFull, 5 = Stores) and store;
 * links are short-lived blob URLs. The per-store page lists only the newest file, so `since` finds at most one.
 */
export class ShufersalAdapter extends BaseAdapter {
  key = 'shufersal' as const;
  chainId = CHAIN_IDS.shufersal;
  private base = 'https://prices.shufersal.co.il';
  async listFiles(kind: FileKind, fileStoreIds: string[] = [], opts?: ListOptions): Promise<RemoteFile[]> {
    const pages = kind === 'Stores' ? ['5&storeId=0'] : fileStoreIds.map((s) => `${SHUFERSAL_CATEGORY[kind]}&storeId=${Number(s)}`);
    const out: RemoteFile[] = [];
    for (const q of pages) {
      const html = await this.text(`${this.base}/FileObject/UpdateCategory?catID=${q}`);
      const entries = [...html.matchAll(/href="(https:\/\/[^"]+)"/g)].map((m) => unescapeHtml(m[1])).map((url) => ({ url, name: decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') }));
      out.push(...pick(this.chainId, kind, entries, kind === 'Stores' ? undefined : fileStoreIds, opts));
    }
    if (kind === 'Stores') return newest(this.chainId, kind, out);
    return opts?.since ? out.sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime()) : out;
  }
}

/** url.publishedprices.co.il (Cerberus): the chain's published public account (user "RamiLevi", no password), CSRF token + session cookie */
export class RamiLevyAdapter extends BaseAdapter {
  key = 'rami_levy' as const;
  chainId = CHAIN_IDS.rami_levy;
  private base = 'https://url.publishedprices.co.il';
  private session: { cookie: string; csrf: string; at: number } | null = null;

  private cookieOf(res: Awaited<ReturnType<FetchLike>>, prev = ''): string {
    const jar = new Map(prev.split('; ').filter(Boolean).map((c) => [c.split('=')[0], c] as const));
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const kv = c.split(';')[0];
      jar.set(kv.split('=')[0], kv);
    }
    return [...jar.values()].join('; ');
  }
  private csrfOf(html: string) {
    return /name="csrftoken"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
  }
  private async login() {
    if (this.session && Date.now() - this.session.at < 20 * 60_000) return this.session;
    const page = await this.get(`${this.base}/login`);
    let cookie = this.cookieOf(page);
    const csrf0 = this.csrfOf(await page.text());
    const body = new URLSearchParams({ username: 'RamiLevi', password: '', csrftoken: csrf0, r: '' }).toString();
    const res = await this.f(`${this.base}/login/user`, {
      method: 'POST',
      headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded', cookie },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (res.status >= 400) throw new Error(`login refused: HTTP ${res.status}`);
    cookie = this.cookieOf(res, cookie);
    const files = await this.get(`${this.base}/file`, { headers: { cookie } });
    cookie = this.cookieOf(files, cookie);
    const csrf = this.csrfOf(await files.text());
    if (!csrf) throw new Error('login failed: no session token on the file page');
    this.session = { cookie, csrf, at: Date.now() };
    return this.session;
  }
  private async dir(search: string): Promise<Array<{ name: string; url: string }>> {
    const s = await this.login();
    const res = await this.get(`${this.base}/file/json/dir`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: s.cookie },
      body: new URLSearchParams({ iDisplayLength: '100000', sSearch: search, csrftoken: s.csrf }).toString(),
    });
    const j = JSON.parse(await res.text()) as { aaData?: Array<{ fname?: string; name?: string }> };
    return (j.aaData ?? []).map((r) => r.fname ?? r.name ?? '').filter(Boolean).map((name) => ({ name, url: `${this.base}/file/d/${encodeURIComponent(name)}` }));
  }
  async listFiles(kind: FileKind, fileStoreIds: string[] = [], opts?: ListOptions): Promise<RemoteFile[]> {
    if (kind === 'Stores') return newest(this.chainId, kind, await this.dir(`Stores${this.chainId}`));
    const out: RemoteFile[] = [];
    // "Price7290058140886-001-039" does not match the PriceFull names ("PriceFull7290058140886-…"), nor "Promo" the PromoFull ones
    for (const s of fileStoreIds) out.push(...pick(this.chainId, kind, await this.dir(`${kind}${this.chainId}-001-${String(Number(s)).padStart(3, '0')}`), [s], opts));
    return opts?.since ? out.sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime()) : out;
  }
  protected downloadInit() {
    return { headers: { cookie: this.session?.cookie ?? '' } };
  }
  async download(file: RemoteFile): Promise<Uint8Array> {
    await this.login();
    return super.download(file);
  }
}

/** prices.carrefour.co.il: the day's file list is embedded in the page as JSON (`const files = [...]`, `path = 'YYYYMMDD'`) */
export class CarrefourAdapter extends BaseAdapter {
  key = 'carrefour' as const;
  chainId = CHAIN_IDS.carrefour;
  private base = 'https://prices.carrefour.co.il';
  async listFiles(kind: FileKind, fileStoreIds?: string[], opts?: ListOptions): Promise<RemoteFile[]> {
    const html = await this.text(`${this.base}/`);
    const path = /path\s*=\s*'(\d{8})'/.exec(html)?.[1];
    const json = /const files\s*=\s*(\[[\s\S]*?\]);/.exec(html)?.[1];
    if (!path || !json) throw new Error('file list not found on the page');
    const files = JSON.parse(json) as Array<{ name: string }>;
    return pick(this.chainId, kind, files.map((f) => ({ name: f.name, url: `${this.base}/${path}/${f.name}` })), fileStoreIds, opts);
  }
}

/** laibcatalog.co.il: a JSON list per chain (`webapi/api/getfiles?edi=<chain id>`), files under `webapi/<chain id>/` */
export class VictoryAdapter extends BaseAdapter {
  key = 'victory' as const;
  chainId = CHAIN_IDS.victory;
  private base = 'https://laibcatalog.co.il';
  async listFiles(kind: FileKind, fileStoreIds?: string[], opts?: ListOptions): Promise<RemoteFile[]> {
    const list = JSON.parse(await this.text(`${this.base}/webapi/api/getfiles?edi=${this.chainId}`)) as Array<{ fileName: string }>;
    return pick(this.chainId, kind, list.map((f) => ({ name: f.fileName, url: `${this.base}/webapi/${this.chainId}/${f.fileName}` })), fileStoreIds, opts);
  }
}

export function createAdapter(key: ChainKey, o?: AdapterOptions): ChainAdapter {
  switch (key) {
    case 'shufersal':
      return new ShufersalAdapter(o);
    case 'rami_levy':
      return new RamiLevyAdapter(o);
    case 'carrefour':
      return new CarrefourAdapter(o);
    case 'victory':
      return new VictoryAdapter(o);
  }
}
