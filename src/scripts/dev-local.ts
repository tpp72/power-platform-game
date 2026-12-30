import { spawn } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createClient } from "../db/client.ts";
import { setupDatabase } from "../db/setup.ts";
import { seedDatabase } from "../seed/seed.ts";
import { LOCAL_DB_FILE } from "./local-db.ts";

/** Runs the whole game on this computer: temporary database, sample content and `next dev`. Never touches Atlas. */
const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" }, binary: { version: "8.0.4" } });
const uri = server.getUri();
const client = createClient(uri);
await setupDatabase(client.db("game_local"));
await seedDatabase(client.db("game_local"));
await client.close();
await writeFile(LOCAL_DB_FILE, uri);
console.log("ฐานข้อมูลชั่วคราวพร้อมแล้ว ข้อมูลจะหายเมื่อปิดคำสั่งนี้");

const port = process.env.PORT ?? "3000";
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--port", port], {
  stdio: "inherit",
  // Set here because these win over .env.local, which points at Atlas.
  env: {
    ...process.env, MONGODB_URI: uri, MONGODB_DB: "game_local", MONGODB_PURGE_URI: "",
    BETTER_AUTH_URL: `http://localhost:${port}`, BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    REWARD_CODE_KEY: randomBytes(32).toString("base64"), CRON_SECRET: "local",
    RESEND_API_KEY: "", EMAIL_FROM: "", // links are printed here instead of sent
  },
});
const stop = () => next.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
next.on("exit", async (code) => {
  await rm(LOCAL_DB_FILE, { force: true });
  await server.stop();
  process.exit(code ?? 0);
});
