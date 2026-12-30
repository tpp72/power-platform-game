import { seedDatabase } from "../seed/seed.ts";
import { run } from "./run.ts";

await run(async (db) => {
  const added = await seedDatabase(db);
  console.log(`ฐานข้อมูล ${db.databaseName}: เพิ่มข้อมูลตัวอย่าง ${added} แถว`);
});
