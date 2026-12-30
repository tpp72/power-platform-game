import "server-only";
import { ObjectId, type ClientSession, type Db, type Document, type Filter, type Sort } from "mongodb";
import { getAppDb } from "../../db/app.ts";
import { collections } from "../../db/collections.ts";
import type { Base, OwnedTable, Rows, TableName } from "./rows.ts";

export interface FindOptions { sort?: Sort; limit?: number; projection?: Document }
export interface UpdateOptions { upsert?: boolean; arrayFilters?: Document[] }
type NewRow<T> = Omit<T, keyof Base | "deleted_at" | "deleted_by"> & { _id?: ObjectId };

/**
 * The only way game code reaches a collection. Adds `deleted_at: null` to every filter, keeps timestamps,
 * and, for a table opened with `owned`, forces the player's id into every filter and insert.
 */
export class Table<T extends Base> {
  constructor(
    private readonly db: Db,
    private readonly name: TableName,
    private readonly session: ClientSession | undefined,
    private readonly scope: Document = {},
    private readonly deletedRows = false,
  ) {}

  private get softDelete() { return collections[this.name]!.softDelete !== false; }
  private get rows() { return this.db.collection(this.name); }
  private where(filter: Filter<T>): Document {
    // The scope is a separate clause, so a filter on the same field can only narrow it.
    const parts = [this.scope, this.softDelete && !this.deletedRows ? { deleted_at: null } : {}, filter as Document]
      .filter((part) => Object.keys(part).length);
    return parts.length > 1 ? { $and: parts } : (parts[0] ?? {});
  }

  /** Includes soft-deleted rows. For play history, exports and accounts being deleted. */
  withDeleted(): Table<T> { return new Table(this.db, this.name, this.session, this.scope, true); }

  async find(filter: Filter<T> = {}, options: FindOptions = {}): Promise<T[]> {
    return (await this.rows.find(this.where(filter), { ...options, session: this.session }).toArray()) as unknown as T[];
  }
  async findOne(filter: Filter<T>, options: FindOptions = {}): Promise<T | null> {
    return (await this.rows.findOne(this.where(filter), { ...options, session: this.session })) as unknown as T | null;
  }
  count(filter: Filter<T> = {}): Promise<number> {
    return this.rows.countDocuments(this.where(filter), { session: this.session });
  }
  async aggregate<R extends Document>(match: Filter<T>, stages: Document[]): Promise<R[]> {
    return this.rows.aggregate<R>([{ $match: this.where(match) }, ...stages], { session: this.session }).toArray();
  }

  async insert(fields: NewRow<T>): Promise<T> {
    const now = new Date();
    const row = {
      _id: new ObjectId(), ...fields, ...this.scope, created_at: now, updated_at: now,
      ...(this.softDelete ? { deleted_at: null, deleted_by: null } : {}),
    };
    await this.rows.insertOne(row, { session: this.session });
    return row as unknown as T;
  }

  async insertMany(rows: NewRow<T>[]): Promise<void> {
    const now = new Date();
    if (!rows.length) return;
    await this.rows.insertMany(rows.map((fields) => ({
      _id: new ObjectId(), ...fields, ...this.scope, created_at: now, updated_at: now,
      ...(this.softDelete ? { deleted_at: null, deleted_by: null } : {}),
    })), { session: this.session });
  }

  /** Changes at most one row and returns it as it is afterwards, or null when nothing matched. */
  async update(filter: Filter<T>, change: Document, options: UpdateOptions = {}): Promise<T | null> {
    const { upsert, arrayFilters } = options;
    return (await this.rows.findOneAndUpdate(this.where(filter), this.stamped(change, upsert), {
      session: this.session, returnDocument: "after", upsert: upsert ?? false, ...(arrayFilters ? { arrayFilters } : {}),
    })) as unknown as T | null;
  }
  async updateMany(filter: Filter<T>, change: Document): Promise<number> {
    return (await this.rows.updateMany(this.where(filter), this.stamped(change), { session: this.session })).modifiedCount;
  }

  private stamped(change: Document, upsert = false): Document {
    const now = new Date();
    return {
      ...change,
      $set: { ...change.$set, updated_at: now },
      ...(upsert
        ? {
            $setOnInsert: {
              ...change.$setOnInsert, created_at: now,
              ...(this.softDelete ? { deleted_by: null } : {}),
            },
          }
        : {}),
    };
  }
}

export class Data {
  constructor(readonly db: Db, readonly session?: ClientSession) {}

  table<K extends TableName>(name: K): Table<Rows[K]> { return new Table(this.db, name, this.session); }
  /** Rows of one player only. */
  owned<K extends OwnedTable>(name: K, userId: ObjectId): Table<Rows[K]> {
    return new Table(this.db, name, this.session, { user_id: userId });
  }

  /** Retries on write conflicts, so `work` must not keep state between calls. */
  transaction<R>(work: (tx: Data) => Promise<R>): Promise<R> {
    if (this.session) return work(this);
    return this.db.client.withSession((session) =>
      session.withTransaction(() => work(new Data(this.db, session)), {
        readConcern: { level: "snapshot" }, writeConcern: { w: "majority" },
      }));
  }
}

export const openData = async (): Promise<Data> => new Data(await getAppDb());

export const isDuplicate = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
