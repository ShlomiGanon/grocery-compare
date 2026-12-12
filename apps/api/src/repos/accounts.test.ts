import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type DbHandle } from '../db/database';
import { migrate } from '../db/migrate';
import { freshDb } from '../test/context';
import { EmailTakenError, KyselyAccountRepository } from './accounts';

const handles: DbHandle[] = [];
afterEach(async () => {
  while (handles.length) await handles.pop()!.close();
});
const make = () => {
  const h = freshDb();
  handles.push(h);
  return { h, repo: new KyselyAccountRepository(h.db) };
};

describe('accounts on SQLite', () => {
  it('anonymous user → claim → lookup (case-insensitive email); duplicate email rejected', async () => {
    const { repo } = make();
    const anon = await repo.createUser();
    expect(anon.isAnonymous).toBe(true);
    const claimed = await repo.claim(anon.id, 'Me@Example.com', 'hash');
    expect(claimed).toMatchObject({ id: anon.id, isAnonymous: false, email: 'me@example.com' });
    expect((await repo.findByEmail('ME@example.COM'))?.id).toBe(anon.id);
    await expect(repo.createUser('me@example.com', 'x')).rejects.toBeInstanceOf(EmailTakenError);
    const other = await repo.createUser();
    await expect(repo.claim(other.id, 'me@example.com', 'x')).rejects.toBeInstanceOf(EmailTakenError);
  });

  it('baskets: CRUD, JSON round trip incl. Hebrew, ownership isolation, newest first', async () => {
    const { repo } = make();
    const [u1, u2] = [await repo.createUser(), await repo.createUser()];
    const items = [{ productId: 'prd_a', qty: 2.5, nameHe: 'עגבניות "שרי"' }] as never;
    const b = await repo.createBasket(u1.id, { name: 'קניות שבועיות', items });
    expect(b.items).toEqual(items);
    expect(await repo.getBasket(u2.id, b.id)).toBeNull();
    expect(await repo.updateBasket(u2.id, b.id, { name: 'hack', items: [] })).toBeNull();
    expect(await repo.deleteBasket(u2.id, b.id)).toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    const b2 = await repo.createBasket(u1.id, { name: 'שני', items: [] });
    expect((await repo.listBaskets(u1.id)).map((x) => x.id)).toEqual([b2.id, b.id]);
    await new Promise((r) => setTimeout(r, 5));
    const up = await repo.updateBasket(u1.id, b.id, { name: 'חדש', items: [] });
    expect(up?.name).toBe('חדש');
    expect((await repo.listBaskets(u1.id))[0].id).toBe(b.id);
    expect(await repo.deleteBasket(u1.id, b.id)).toBe(true);
    expect(await repo.getBasket(u1.id, b.id)).toBeNull();
  });

  it('preferences round trip with defaults', async () => {
    const { repo } = make();
    const u = await repo.createUser();
    const defaults = await repo.getPreferences(u.id);
    const saved = await repo.setPreferences(u.id, defaults);
    expect(await repo.getPreferences(u.id)).toEqual(saved);
  });

  it('foreign keys enforced, user delete cascades to baskets, json_valid check rejects garbage', async () => {
    const { h, repo } = make();
    expect(h.raw.pragma('foreign_keys', { simple: true })).toBe(1);
    await expect(repo.createBasket('missing-user', { name: 'x', items: [] })).rejects.toThrow();
    const u = await repo.createUser();
    await repo.createBasket(u.id, { name: 'x', items: [] });
    expect(() => h.raw.prepare("INSERT INTO baskets(id, owner_id, name, items) VALUES ('z', ?, 'n', 'not json')").run(u.id)).toThrow();
    await h.db.deleteFrom('users').where('id', '=', u.id).execute();
    expect(await repo.listBaskets(u.id)).toEqual([]);
  });
});

describe('database file, WAL and migrations', () => {
  it('file database: WAL mode, survives reopen, migrations run once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'grocery-db-'));
    const file = join(dir, 'nested', 'g.db');
    const open: Array<{ close(): Promise<void> }> = [];
    try {
      const a = openDatabase(file);
      open.push(a);
      expect(a.raw.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(a.raw.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(migrate(a.raw)).toEqual(['001_init.sql', '002_products.sql', '003_priceil.sql', '004_store_locations.sql', '005_real_data_repairs.sql', '006_unlocated_stores.sql', '007_price_cache.sql', '008_promotions.sql', 'drizzle/0000_baseline', 'drizzle/0001_price_files', 'drizzle/0002_registry_learning', 'drizzle/0003_pack_sizes']);
      expect(migrate(a.raw)).toEqual([]);
      await new KyselyAccountRepository(a.db).createUser('a@b.co', 'h');
      await open.pop()!.close();
      const b = openDatabase(file);
      open.push(b);
      expect(migrate(b.raw)).toEqual([]);
      expect((await new KyselyAccountRepository(b.db).findByEmail('a@b.co'))?.email).toBe('a@b.co');
    } finally {
      // close before deleting: on Windows an open database file cannot be removed, and that EPERM would hide the real failure
      for (const h of open) await h.close().catch(() => undefined);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a failing migration rolls back completely', () => {
    const h = freshDb();
    handles.push(h);
    const dir = mkdtempSync(join(tmpdir(), 'grocery-mig-'));
    try {
      writeFileSync(join(dir, '900_bad.sql'), 'CREATE TABLE ok_table(x); INSERT INTO nope VALUES (1);');
      expect(() => migrate(h.raw, dir)).toThrow();
      expect(h.raw.prepare("SELECT name FROM sqlite_master WHERE name = 'ok_table'").get()).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
