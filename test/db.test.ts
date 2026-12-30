import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { Db, MongoClient } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import { checks } from "../src/db/checks.ts";
import { createClient, readConfig } from "../src/db/client.ts";
import { collections, indexesFor } from "../src/db/collections.ts";
import { setupDatabase } from "../src/db/setup.ts";

let server: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;

beforeAll(async () => {
  // Same major version as the Atlas cluster; transactions need a replica set.
  server = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: "8.0.4" } });
  client = createClient(server.getUri());
  db = client.db("test");
  const report = await setupDatabase(db);
  expect(report.created).toHaveLength(30);
});

afterAll(async () => {
  await client?.close();
  await server?.stop();
});

test.each(Object.entries(checks))("%s", async (_title, check) => {
  await check(db, client);
});

test("every reference field has a full index", () => {
  for (const [name, def] of Object.entries(collections)) {
    if (name === "audit_log") continue;
    const leading = indexesFor(name).filter((i) => !i.partialFilterExpression).map((i) => Object.keys(i.key)[0]);
    for (const field of Object.keys(def.fields).filter((f) => f.endsWith("_id"))) {
      expect(leading, `${name}.${field}`).toContain(field);
    }
  }
});

test("config refuses an unfinished connection string", () => {
  expect(() => readConfig({})).toThrow("MONGODB_URI");
  expect(() => readConfig({ MONGODB_URI: "mongodb+srv://u:<db_password>@h", MONGODB_DB: "d" })).toThrow("db_password");
});
