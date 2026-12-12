import { sql, type Selectable } from 'kysely';
import type { Product } from '@grocery/shared';
import type { Db, ProductsTable } from '../db/schema';
import { BaseRegistry, type ProductRecord, type SearchOptions } from './registry';
import { searchForm } from './search-text';

const toProduct = (r: Selectable<ProductsTable>): Product => ({
  id: r.id,
  gtin: r.gtin,
  nameHe: r.name_he,
  brand: r.brand,
  category: r.category,
  size: r.size_value != null && r.size_unit ? { value: r.size_value, unit: r.size_unit } : null,
  isWeighted: r.is_weighted === 1,
});

const MAX_REDIRECT_DEPTH = 20;

/**
 * Product registry on Kysely. All queries are portable SQL; the only SQLite-specific parts are
 * (1) the FTS5 trigram search in `search()` and (2) INSERT .. ON CONFLICT syntax, which Postgres
 * also supports. See docs/TECHNICAL.md "Switching back to Postgres".
 */
export class KyselyProductRegistry extends BaseRegistry {
  constructor(private db: Db) {
    super();
  }

  protected async findAlias(chainId: string, code: string) {
    const r = await this.db.selectFrom('product_aliases').select('product_id').where('chain_id', '=', chainId).where('chain_item_code', '=', code).executeTakeFirst();
    return r?.product_id ?? null;
  }
  protected async findByGtin(gtin: string) {
    const r = await this.db.selectFrom('products').select('id').where('gtin', '=', gtin).executeTakeFirst();
    return r?.id ?? null;
  }
  protected async findByMatchKey(key: string) {
    const r = await this.db.selectFrom('products').select('id').where('match_key', '=', key).where('gtin', 'is', null).where('merged_into', 'is', null).orderBy('created_at').orderBy('id').limit(1).executeTakeFirst();
    return r?.id ?? null;
  }
  protected async insertProduct(p: ProductRecord) {
    await this.db
      .insertInto('products')
      .values({
        id: p.id, gtin: p.gtin, name_he: p.nameHe, brand: p.brand, category: p.category,
        size_value: p.size?.value ?? null, size_unit: p.size?.unit ?? null, is_weighted: p.isWeighted ? 1 : 0,
        match_key: p.matchKey, search_text: p.searchText, merged_into: null,
      })
      .execute();
  }
  /** saved single-barcode products of this source without a pack size, each with its barcode (alias code "b:<barcode>") */
  async unsizedBarcodes(chainId: string, limit: number): Promise<Array<{ productId: string; barcode: string }>> {
    const rows = await this.db
      .selectFrom('products as p')
      .innerJoin('product_aliases as a', 'a.product_id', 'p.id')
      .select(['p.id as id', (eb) => eb.fn.min('a.chain_item_code').as('code')])
      .where('p.size_value', 'is', null)
      .where('p.merged_into', 'is', null)
      .where('a.chain_id', '=', chainId)
      .where('a.chain_item_code', 'like', 'b:%')
      .where('p.is_weighted', '=', 0)
      .groupBy('p.id')
      // only single-barcode products: one barcode's size says nothing about the other pack sizes in a multi-barcode group
      .having((eb) => eb.fn.count('a.chain_item_code'), '=', 1)
      .orderBy('p.id')
      .limit(limit)
      .execute();
    return rows.flatMap((r) => (r.code ? [{ productId: r.id, barcode: r.code.slice(2) }] : []));
  }
  async setSize(id: string, size: { value: number; unit: 'kg' | 'l' | 'unit' }) {
    await this.db.updateTable('products').set({ size_value: size.value, size_unit: size.unit }).where('id', '=', id).execute();
  }

  protected async setSizeIfMissing(id: string, size: { value: number; unit: 'kg' | 'l' | 'unit' }) {
    await this.db.updateTable('products').set({ size_value: size.value, size_unit: size.unit }).where('id', '=', id).where('size_value', 'is', null).execute();
  }
  protected async upsertAlias(chainId: string, code: string, productId: string, chainName: string) {
    const now = new Date().toISOString();
    await this.db
      .insertInto('product_aliases')
      .values({ chain_id: chainId, chain_item_code: code, product_id: productId, chain_name: chainName })
      .onConflict((oc) => oc.columns(['chain_id', 'chain_item_code']).doUpdateSet({ chain_name: chainName, product_id: productId, last_seen: now }))
      .execute();
  }

  /** follow merged_into redirects with a recursive CTE */
  protected async redirect(id: string) {
    const rows = await this.db
      .withRecursive('chain(id, merged_into, depth)', (qb) =>
        qb
          .selectFrom('products')
          .select(['id', 'merged_into', sql<number>`0`.as('depth')])
          .where('id', '=', id)
          .unionAll((qb2) =>
            qb2
              .selectFrom('products as p')
              .innerJoin('chain as c', 'c.merged_into', 'p.id')
              .select(['p.id', 'p.merged_into', sql<number>`c.depth + 1`.as('depth')])
              .where('c.depth', '<', MAX_REDIRECT_DEPTH),
          ),
      )
      .selectFrom('chain')
      .select('id')
      .where('merged_into', 'is', null)
      .limit(1)
      .execute();
    return rows[0]?.id ?? null;
  }

  /** one read for every id; only the merged ones (rare) follow their redirect chain. Same answer as one redirect per id. */
  override async canonicalize(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uniq = [...new Set(ids)];
    if (!uniq.length) return out;
    const rows = await this.db.selectFrom('products').select(['id', 'merged_into']).where('id', 'in', uniq).execute();
    const merged = new Set<string>();
    for (const r of rows) (r.merged_into === null ? out.set(r.id, r.id) : merged.add(r.id));
    for (const id of merged) {
      const c = await this.redirect(id);
      if (c) out.set(id, c);
    }
    // the input order, as the per-id version gives it
    return new Map(uniq.filter((id) => out.has(id)).map((id) => [id, out.get(id)!]));
  }

  async getProducts(ids: string[]) {
    if (!ids.length) return [];
    const canon = [...new Set((await this.canonicalize(ids)).values())];
    if (!canon.length) return [];
    const rows = await this.db.selectFrom('products').selectAll().where('id', 'in', canon).execute();
    return rows.map(toProduct);
  }

  async search(q: string, limit: number, chainIds?: readonly string[], opts: SearchOptions = {}): Promise<Product[]> {
    const s = searchForm(q);
    if (!s) return [];
    if (chainIds && chainIds.length === 0) return [];
    const carried = chainIds
      ? sql<boolean>`EXISTS (SELECT 1 FROM product_aliases a WHERE a.product_id = products.id AND a.chain_id IN (${sql.join([...chainIds])}))`
      : sql<boolean>`1 = 1`;
    // exact barcode
    if (/^\d{6,14}$/.test(s)) {
      const rows = await this.db.selectFrom('products').selectAll().where('merged_into', 'is', null).where('gtin', '=', s.replace(/^0+/, '')).where(carried).limit(limit).execute();
      return rows.map(toProduct);
    }
    const tokens = s.split(' ').filter(Boolean);
    // FTS5 trigram needs >= 3 chars per term; shorter tokens are filtered with LIKE instead.
    const long = tokens.filter((t) => [...t].length >= 3);
    const short = tokens.filter((t) => [...t].length < 3);
    let qb = this.db.selectFrom('products').selectAll().where('merged_into', 'is', null).where(carried);
    if (long.length) {
      const match = long.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ');
      qb = qb.where(sql<boolean>`products.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ${match})`);
    }
    for (const t of short) {
      const pattern = `%${t.replace(/[!%_]/g, '!$&')}%`; // '!' is the LIKE escape character
      qb = qb.where(sql<boolean>`products.search_text LIKE ${pattern} ESCAPE '!'`);
    }
    // with an area snapshot, a wider page is re-ranked so products carried nearby are not buried behind exotic ones
    const rank = opts.carriedIn;
    const rows = await qb.orderBy(sql`length(name_he)`).orderBy('name_he').limit(rank ? limit * 5 : limit).execute();
    if (!rank) return rows.map(toProduct);
    const counted = rows.map((r, i) => ({ r, i, n: rank(r.id) }));
    counted.sort((a, b) => b.n - a.n || a.i - b.i);
    return counted.slice(0, limit).map((x) => toProduct(x.r));
  }

  async byCategory(category: string, limit: number) {
    const rows = await this.db.selectFrom('products').selectAll().where('merged_into', 'is', null).where('category', '=', category).orderBy('id').limit(limit).execute();
    return rows.map(toProduct);
  }

  async codesFor(chainId: string, productIds: string[]) {
    const out = new Map<string, string[]>();
    if (!productIds.length) return out;
    const rows = await this.db.selectFrom('product_aliases').select(['product_id', 'chain_item_code']).where('chain_id', '=', chainId).where('product_id', 'in', productIds).execute();
    for (const r of rows) (out.get(r.product_id) ?? out.set(r.product_id, []).get(r.product_id)!).push(r.chain_item_code);
    return out;
  }
  async productIdsFor(chainId: string, codes: string[]) {
    const out = new Map<string, string>();
    if (!codes.length) return out;
    for (let i = 0; i < codes.length; i += 500) {
      const rows = await this.db.selectFrom('product_aliases').select(['chain_item_code', 'product_id']).where('chain_id', '=', chainId).where('chain_item_code', 'in', codes.slice(i, i + 500)).execute();
      for (const r of rows) out.set(r.chain_item_code, r.product_id);
    }
    return out;
  }

  async merge(fromId: string, intoId: string) {
    const [from, into] = [await this.redirect(fromId), await this.redirect(intoId)];
    if (!from || !into) throw new Error('unknown product');
    if (from === into) return;
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('products').set({ merged_into: into }).where('id', '=', from).execute();
      await trx.updateTable('product_aliases').set({ product_id: into }).where('product_id', '=', from).execute();
    });
  }
}
