import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { BackupScheduler, backupDatabase, listBackups, newestBackupAgeMs } from './backup';
import { openDatabase } from './database';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
function fileDb() {
  const dir = mkdtempSync(join(tmpdir(), 'backup-'));
  dirs.push(dir);
  const databasePath = join(dir, 'grocery.db');
  const h = openDatabase(databasePath);
  h.raw.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('a'), ('b')");
  return { dir, databasePath, h };
}
const at = (iso: string) => () => new Date(iso);

describe('database backups', () => {
  it('writes a consistent copy into <database folder>/backups, named by time', async () => {
    const { dir, databasePath, h } = fileDb();
    const { file } = await backupDatabase(h.raw, { databasePath, keep: 7, now: at('2026-12-06T09:30:05Z') });
    expect(file).toBe(join(dir, 'backups', 'grocery-20261206-093005.db'));
    const copy = new BetterSqlite3(file, { readonly: true });
    expect(copy.prepare('SELECT count(*) FROM t').pluck().get()).toBe(2);
    copy.close();
    await h.close();
  });

  it('keeps the newest 7 and deletes older ones; other files in the folder are left alone', async () => {
    const { dir, databasePath, h } = fileDb();
    mkdirSync(join(dir, 'backups'));
    writeFileSync(join(dir, 'backups', 'grocery-before-migration.db'), 'kept by hand');
    for (let d = 1; d <= 9; d++) await backupDatabase(h.raw, { databasePath, keep: 7, now: at(`2026-12-0${d}T03:00:00Z`) });
    const kept = listBackups({ databasePath }).map((f) => basename(f));
    expect(kept).toEqual([3, 4, 5, 6, 7, 8, 9].map((d) => `grocery-2026120${d}-030000.db`));
    expect(existsSync(join(dir, 'backups', 'grocery-20261201-030000.db'))).toBe(false);
    expect(readdirSync(join(dir, 'backups'))).toHaveLength(8); // 7 backups + the hand-made copy
    await h.close();
  });

  it('the scheduler backs up at once when there is no backup or the newest is older than the interval, and not otherwise', async () => {
    const { databasePath, h } = fileDb();
    const s = new BackupScheduler(h.raw, { databasePath, keep: 7, intervalHours: 24 });
    expect(newestBackupAgeMs({ databasePath })).toBe(Infinity);
    const first = await s.tick();
    expect(first).toBeTruthy();
    expect(await s.tick()).toBeNull(); // fresh: nothing to do
    const old = (Date.now() - 25 * 3_600_000) / 1000;
    utimesSync(first!, old, old); // a day and an hour later
    expect(await s.tick()).toBeTruthy();
    await h.close();
  });

  it('a failed backup is logged and retried at the next check, not thrown', async () => {
    const { databasePath, h } = fileDb();
    const warned: unknown[] = [];
    await h.close(); // closed connection: backup() fails
    const s = new BackupScheduler(h.raw, { databasePath, keep: 7, intervalHours: 24, log: { info: () => {}, warn: (o) => warned.push(o) } });
    expect(await s.tick()).toBeNull();
    expect(warned).toHaveLength(1);
  });
});
