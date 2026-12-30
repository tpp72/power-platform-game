import { isDeepStrictEqual } from "node:util";
import type { Db } from "mongodb";
import { authIndexes, collections, indexesFor, LOCKS, validatorFor } from "./collections.ts";

export interface SetupReport {
  created: string[];
  updated: string[];
  /** Indexes in the database that the code does not declare. Reported, never dropped. */
  unknownIndexes: string[];
}

/** Creates or updates every collection, validator and index. Safe to run again; never deletes data. */
export async function setupDatabase(db: Db): Promise<SetupReport> {
  const report: SetupReport = { created: [], updated: [], unknownIndexes: [] };
  const existing = new Map((await db.listCollections().toArray()).map((c) => [c.name, c]));

  for (const [name, def] of Object.entries(collections)) {
    const validator = validatorFor(def);
    const current = existing.get(name) as { options?: { validator?: unknown } } | undefined;
    if (!current) {
      await db.createCollection(name, { validator, validationLevel: "strict", validationAction: "error" });
      report.created.push(name);
    } else if (!isDeepStrictEqual(current.options?.validator, validator)) {
      await db.command({ collMod: name, validator, validationLevel: "strict", validationAction: "error" });
      report.updated.push(name);
    }

    const wanted = indexesFor(name);
    if (wanted.length) await db.collection(name).createIndexes(wanted);
    const declared = new Set(["_id_", ...wanted.map((i) => i.name)]);
    for (const found of await db.collection(name).indexes()) {
      if (!declared.has(found.name)) report.unknownIndexes.push(`${name}.${found.name}`);
    }
  }

  // Creates the collection too when it is not there yet.
  for (const [name, indexes] of Object.entries(authIndexes)) await db.collection(name).createIndexes(indexes);

  const now = new Date();
  for (const name of LOCKS) {
    await db
      .collection("system_lock")
      .updateOne({ name }, { $setOnInsert: { name, version: 0, created_at: now, updated_at: now } }, { upsert: true });
  }
  return report;
}
