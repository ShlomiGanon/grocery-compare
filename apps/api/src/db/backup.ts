import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';

/**
 * Local backups of the SQLite file: `<database folder>/backups/<name>-YYYYMMDD-HHMMSS.db` (apps/api/data/ is git-ignored), the newest
 * `keep` kept. SQLite's online backup copies a consistent snapshot while the API keeps writing (WAL), so no downtime.
 */
export interface BackupOptions {
  /** the database file (not ":memory:") */
  databasePath: string;
  /** backups kept; older ones are deleted after each new backup */
  keep: number;
  /** default: <database folder>/backups */
  dir?: string;
  now?: () => Date;
}

export const backupDir = (o: Pick<BackupOptions, 'databasePath' | 'dir'>) => o.dir ?? join(dirname(o.databasePath), 'backups');

const prefixOf = (databasePath: string) => basename(databasePath, extname(databasePath)) + '-';
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15); // YYYYMMDD-HHMMSS (UTC)

/** this database's backups, oldest first (the name sorts by time) */
export function listBackups(o: Pick<BackupOptions, 'databasePath' | 'dir'>): string[] {
  const dir = backupDir(o);
  const prefix = prefixOf(o.databasePath);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => n.startsWith(prefix) && /-\d{8}-\d{6}\.db$/.test(n)).sort().map((n) => join(dir, n));
}

/** copies the open database into a new backup file and deletes the oldest beyond `keep`; returns the new file and the deleted ones */
export async function backupDatabase(raw: BetterSqlite3.Database, o: BackupOptions): Promise<{ file: string; removed: string[] }> {
  const dir = backupDir(o);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${prefixOf(o.databasePath)}${stamp((o.now ?? (() => new Date()))())}.db`);
  await raw.backup(file);
  const all = listBackups(o);
  const removed = all.slice(0, Math.max(0, all.length - o.keep));
  for (const f of removed) unlinkSync(f);
  return { file, removed };
}

/** age in ms of the newest backup (Infinity when there is none) */
export function newestBackupAgeMs(o: Pick<BackupOptions, 'databasePath' | 'dir'> & { now?: () => Date }): number {
  const newest = listBackups(o).at(-1);
  if (!newest) return Infinity;
  return (o.now ?? (() => new Date()))().getTime() - statSync(newest).mtimeMs;
}

/**
 * The daily backup, on the API's own timers like the store sync and the price refresh: started after the server listens, stopped on
 * shutdown. It checks every hour whether the newest backup is older than the interval, so a machine that was asleep or an API that was
 * restarted catches up at once instead of waiting a full day.
 */
export class BackupScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(
    private readonly raw: BetterSqlite3.Database,
    private readonly o: BackupOptions & {
      intervalHours: number;
      checkEveryMs?: number;
      log?: { info(o: unknown, m?: string): void; warn(o: unknown, m?: string): void };
    },
  ) {}

  /** one check: backs up when the newest backup is older than the interval; returns the new file, if any */
  async tick(): Promise<string | null> {
    if (this.busy || newestBackupAgeMs(this.o) < this.o.intervalHours * 3_600_000) return null;
    this.busy = true;
    try {
      const { file, removed } = await backupDatabase(this.raw, this.o);
      this.o.log?.info({ file: basename(file), removed: removed.length }, 'database backup written');
      return file;
    } catch (e) {
      this.o.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'database backup failed; retried at the next check');
      return null;
    } finally {
      this.busy = false;
    }
  }

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.o.checkEveryMs ?? 3_600_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
