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

  async getPreferences(ownerId: string) {
    const r = await this.db.selectFrom('users').select('preferences').where('id', '=', ownerId).executeTakeFirst();
    return UserPreferencesSchema.parse(r ? JSON.parse(r.preferences) : {});
  }
  async setPreferences(ownerId: string, p: UserPreferences) {
    await this.db.updateTable('users').set({ preferences: JSON.stringify(p) }).where('id', '=', ownerId).execute();
    return p;
  }
}
