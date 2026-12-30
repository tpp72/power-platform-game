import { readFile } from "node:fs/promises";
import { z } from "zod";
import { Data } from "../server/data/table.ts";
import { grantRole } from "../server/admin/grant.ts";
import { LOCAL_DB_FILE } from "./local-db.ts";
import { run } from "./run.ts";

/** npm run admin:grant -- <email> [editor|admin|player], or admin:grant:local for the database of dev:local. */
const [email, role = "admin"] = process.argv.slice(2).filter((arg) => arg !== "--local");
const parsed = z.tuple([z.email(), z.enum(["player", "editor", "admin"])]).safeParse([email, role]);
if (!parsed.success) {
  console.error("วิธีใช้: npm run admin:grant -- <อีเมล> [editor|admin|player]");
  process.exit(1);
}
if (process.argv.includes("--local")) {
  const uri = await readFile(LOCAL_DB_FILE, "utf8").catch(() => null);
  if (!uri) {
    console.error("เปิด npm run dev:local ก่อน");
    process.exit(1);
  }
  Object.assign(process.env, { MONGODB_URI: uri, MONGODB_DB: "game_local" });
}
await run(async (db) => {
  const before = await grantRole(new Data(db), ...parsed.data, new Date());
  console.log(`ฐานข้อมูล ${db.databaseName}: เปลี่ยนสิทธิ์จาก ${before} เป็น ${parsed.data[1]} แล้ว`);
});
