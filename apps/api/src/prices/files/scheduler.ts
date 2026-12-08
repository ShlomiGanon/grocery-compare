import { israelClock } from '../../transparency/ingest';
import type { PassReport, PriceFileIngest } from './ingest';

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/** "07:00" → minutes after midnight */
const minutesOf = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : 7 * 60;
};
/** the delta pass runs at this minute of every hour, from the daily run's hour until the last slot (design note, section 4) */
export const DELTA_MINUTE = 20;
export const LAST_DELTA_HOUR = 23;
export const STATE_KEY = 'price_files_last_run_day';

/**
 * The price-file passes on the API's own timer, like the promotions and the backup (it checks every 10 minutes): the full pass once
 * a day after PRICE_FILES_RUN_AT (Israel time), caught up at once after a restart or sleep and never twice a day (the day is kept in
 * the database; a pass with a failed chain list is tried again after an hour), and, when enabled, the delta pass at minute 20 of
 * each hour from the run's hour to 23:20. One pass at a time. Only started when PRICE_FILES_MODE is not off.
 */
export class PriceFileScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private lastAttempt = 0;
  private lastDeltaSlot: string | null = null;
  lastRunDay: string | null = null;

  constructor(
    private ingest: Pick<PriceFileIngest, 'runFull' | 'runDeltas'>,
    private o: {
      runAt: string;
      deltas: boolean;
      state: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
      retryAfterMs?: number;
      now?: () => Date;
      checkEveryMs?: number;
      log?: Logger;
    },
  ) {}

  /** one check; returns which pass ran, if any */
  async tick(): Promise<'full' | 'delta' | null> {
    if (this.busy) return null;
    const now = (this.o.now ?? (() => new Date()))();
    const { date, minutes } = israelClock(now);
    const runAt = minutesOf(this.o.runAt);
    this.lastRunDay ??= await this.o.state.get(STATE_KEY);
    this.busy = true;
    try {
      if (minutes >= runAt && this.lastRunDay !== date && now.getTime() - this.lastAttempt >= (this.o.retryAfterMs ?? 3_600_000)) {
        this.lastAttempt = now.getTime();
        const reports = await this.ingest.runFull();
        if (reports.every((r: PassReport) => !r.error)) {
          this.lastRunDay = date;
          await this.o.state.set(STATE_KEY, date);
        }
        return 'full';
      }
      const hour = Math.floor(minutes / 60);
      const slot = `${date}T${hour}`;
      if (this.o.deltas && minutes >= runAt + DELTA_MINUTE && minutes % 60 >= DELTA_MINUTE && hour <= LAST_DELTA_HOUR && this.lastDeltaSlot !== slot) {
        this.lastDeltaSlot = slot;
        await this.ingest.runDeltas();
        return 'delta';
      }
      return null;
    } catch (e) {
      this.o.log?.warn({ err: e instanceof Error ? e.message : String(e) }, 'price files: pass failed; tried again at the next check');
      return null;
    } finally {
      this.busy = false;
    }
  }

  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.o.checkEveryMs ?? 10 * 60_000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
