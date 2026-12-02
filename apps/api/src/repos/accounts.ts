import { randomUUID } from 'node:crypto';
import type { Selectable } from 'kysely';
import type { SavedBasket, SavedBasketInput, UserPreferences } from '@grocery/shared';
import { UserPreferencesSchema } from '@grocery/shared';
import type { BasketsTable, Db, UsersTable } from '../db/schema';

export interface User {
  id: string;
  email: string | null;
  isAnonymous: boolean;
  passwordHash: string | null;
}

export interface AccountRepository {
  createUser(email?: string, passwordHash?: string): Promise<User>;
  getUser(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  /** Turn an anonymous user into a registered one (keeps its baskets/preferences). */
  claim(userId: string, email: string, passwordHash: string): Promise<User>;
  listBaskets(ownerId: string): Promise<SavedBasket[]>;
  getBasket(ownerId: string, id: string): Promise<SavedBasket | null>;
  createBasket(ownerId: string, input: SavedBasketInput): Promise<SavedBasket>;
  updateBasket(ownerId: string, id: string, input: SavedBasketInput): Promise<SavedBasket | null>;
  deleteBasket(ownerId: string, id: string): Promise<boolean>;
  getPreferences(ownerId: string): Promise<UserPreferences>;
  setPreferences(ownerId: string, prefs: UserPreferences): Promise<UserPreferences>;
  /**
   * Login from a device that had an anonymous account: its preferences and baskets move into the account logged into, and the
   * anonymous account is deleted (see mergePreferences / the basket rules below). No-op when `fromId` is not anonymous.
   */
  mergeAnonymousInto(fromId: string, intoId: string): Promise<{ baskets: number; preferences: boolean }>;
}

/** a preference value that counts as "not set" when merging: missing, null or an empty list */
const isGap = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && v.length === 0);
const sameLocation = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;

/**
 * Merge rules for login (anonymous → account), on the stored JSON, field by field:
 *  - the account never saved preferences: the anonymous ones are taken as they are;
 *  - otherwise the account's value wins, and the anonymous value fills only a gap (missing, null, empty list);
 *  - recent locations are joined: the account's first, then the anonymous ones not already there, at most 3.
 * Returns the merged object and whether anything came from the anonymous side.
 */
export function mergePreferences(account: Record<string, unknown>, anon: Record<string, unknown>): { merged: Record<string, unknown>; changed: boolean } {
  if (!anon.savedAt && Object.keys(anon).length === 0) return { merged: account, changed: false };
  if (!account.savedAt) return { merged: { ...account, ...anon }, changed: Object.keys(anon).length > 0 };
  const merged: Record<string, unknown> = { ...account };
  let changed = false;
  for (const [k, v] of Object.entries(anon)) {
    if (k === 'savedAt' || k === 'recentLocations') continue;
    if (isGap(merged[k]) && !isGap(v)) {
      merged[k] = v;
      changed = true;
    }
  }
  const mine = (account.recentLocations as Array<{ lat: number; lng: number }> | undefined) ?? [];
  const theirs = (anon.recentLocations as Array<{ lat: number; lng: number }> | undefined) ?? [];
  const joined = [...mine];
  for (const l of theirs) if (joined.length < 3 && !joined.some((m) => sameLocation(m, l))) joined.push(l);
  if (joined.length !== mine.length) {
    merged.recentLocations = joined;
    changed = true;
  }
  return { merged, changed };
}

export class EmailTakenError extends Error {}

/** SQLite: SQLITE_CONSTRAINT_UNIQUE / PRIMARYKEY; Postgres: 23505 — keeps the swap contained. */
const isUniqueViolation = (e: unknown) => {
  const code = (e as { code?: string }).code;
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || code === '23505';
};

const toUser = (r: Selectable<UsersTable>): User => ({ id: r.id, email: r.email, isAnonymous: r.is_anonymous === 1, passwordHash: r.password_hash });
const toBasket = (r: Selectable<BasketsTable>): SavedBasket => ({ id: r.id, name: r.name, items: JSON.parse(r.items), updatedAt: r.updated_at });

export class KyselyAccountRepository implements AccountRepository {
  constructor(private db: Db) {}

  async createUser(email?: string, passwordHash?: string) {
    const id = randomUUID();
    try {
      await this.db.insertInto('users').values({ id, email: email?.toLowerCase() ?? null, password_hash: passwordHash ?? null, is_anonymous: email ? 0 : 1, auth_provider: null, auth_subject: null }).execute();
    } catch (e) {
      if (isUniqueViolation(e)) throw new EmailTakenError();
      throw e;
    }
    return (await this.getUser(id))!;
  }
  async getUser(id: string) {
    const r = await this.db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirst();
    return r ? toUser(r) : null;
  }
  async findByEmail(email: string) {
    const r = await this.db.selectFrom('users').selectAll().where('email', '=', email.toLowerCase()).executeTakeFirst();
    return r ? toUser(r) : null;
  }
  async claim(userId: string, email: string, passwordHash: string) {
    try {
      await this.db.updateTable('users').set({ email: email.toLowerCase(), password_hash: passwordHash, is_anonymous: 0 }).where('id', '=', userId).execute();
    } catch (e) {
      if (isUniqueViolation(e)) throw new EmailTakenError();
      throw e;
    }
    return (await this.getUser(userId))!;
  }

  async listBaskets(ownerId: string) {
    const rows = await this.db.selectFrom('baskets').selectAll().where('owner_id', '=', ownerId).orderBy('updated_at', 'desc').orderBy('id').execute();
    return rows.map(toBasket);
  }
  async getBasket(ownerId: string, id: string) {
    const r = await this.db.selectFrom('baskets').selectAll().where('owner_id', '=', ownerId).where('id', '=', id).executeTakeFirst();
    return r ? toBasket(r) : null;
  }
  async createBasket(ownerId: string, input: SavedBasketInput) {
    const id = randomUUID();
    await this.db.insertInto('baskets').values({ id, owner_id: ownerId, name: input.name, items: JSON.stringify(input.items), updated_at: new Date().toISOString() }).execute();
    return (await this.getBasket(ownerId, id))!;
  }
  async updateBasket(ownerId: string, id: string, input: SavedBasketInput) {
    const r = await this.db
      .updateTable('baskets')
      .set({ name: input.name, items: JSON.stringify(input.items), updated_at: new Date().toISOString() })
      .where('owner_id', '=', ownerId)
      .where('id', '=', id)
      .executeTakeFirst();
    return r.numUpdatedRows > 0n ? this.getBasket(ownerId, id) : null;
  }
  async deleteBasket(ownerId: string, id: string) {
    const r = await this.db.deleteFrom('baskets').where('owner_id', '=', ownerId).where('id', '=', id).executeTakeFirst();
    return r.numDeletedRows > 0n;
  }

  private async rawPreferences(ownerId: string): Promise<Record<string, unknown>> {
    const r = await this.db.selectFrom('users').select('preferences').where('id', '=', ownerId).executeTakeFirst();
    try {
      return r ? (JSON.parse(r.preferences) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  async getPreferences(ownerId: string) {
    // a stored value that no longer passes the schema (an older version's data) falls back to the defaults field by field
    const raw = await this.rawPreferences(ownerId);
    const ok = UserPreferencesSchema.safeParse(raw);
    if (ok.success) return ok.data;
    const fields = Object.fromEntries(Object.entries(raw).filter(([k, v]) => UserPreferencesSchema.safeParse({ [k]: v }).success));
    return UserPreferencesSchema.parse(fields);
  }
  async setPreferences(ownerId: string, p: UserPreferences) {
    const saved = { ...p, savedAt: new Date().toISOString() };
    await this.db.updateTable('users').set({ preferences: JSON.stringify(saved) }).where('id', '=', ownerId).execute();
    return saved;
  }

  async mergeAnonymousInto(fromId: string, intoId: string) {
    if (fromId === intoId) return { baskets: 0, preferences: false };
    return this.db.transaction().execute(async (trx) => {
      const from = await trx.selectFrom('users').selectAll().where('id', '=', fromId).executeTakeFirst();
      if (!from || from.is_anonymous !== 1) return { baskets: 0, preferences: false };
      const into = await trx.selectFrom('users').select('preferences').where('id', '=', intoId).executeTakeFirstOrThrow();
      const parse = (t: string) => {
        try {
          return JSON.parse(t) as Record<string, unknown>;
        } catch {
          return {};
        }
      };
      const { merged, changed } = mergePreferences(parse(into.preferences), parse(from.preferences));
      if (changed) await trx.updateTable('users').set({ preferences: JSON.stringify(merged) }).where('id', '=', intoId).execute();

      // baskets: every anonymous basket moves over. One with the same name and the same items as an account basket is a duplicate
      // and is dropped; one with the same name and other items keeps both, the moved one renamed "<name> (2)" (then 3, ...).
      const mine = await trx.selectFrom('baskets').selectAll().where('owner_id', '=', intoId).execute();
      const names = new Set(mine.map((b) => b.name));
      let moved = 0;
      for (const b of await trx.selectFrom('baskets').selectAll().where('owner_id', '=', fromId).orderBy('updated_at').execute()) {
        if (mine.some((m) => m.name === b.name && m.items === b.items)) continue;
        let name = b.name;
        for (let n = 2; names.has(name); n++) name = `${b.name.slice(0, 94)} (${n})`;
        names.add(name);
        await trx.updateTable('baskets').set({ owner_id: intoId, name }).where('id', '=', b.id).execute();
        moved++;
      }
      await trx.deleteFrom('baskets').where('owner_id', '=', fromId).execute();
      await trx.deleteFrom('users').where('id', '=', fromId).execute();
      return { baskets: moved, preferences: changed };
    });
  }
}
