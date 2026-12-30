import { strToU8, zipSync } from "fflate";
import { ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Browser, guest, member, playRound, skipRun, staff, stageId, startServer, totp, wait } from "./api-helper.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: Db;
let stop: () => Promise<void>;
let ed: Awaited<ReturnType<typeof staff>>;
let ed2: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
beforeAll(async () => {
  ({ db, stop } = await startServer());
  [ed, ed2, admin] = [await staff(db, "editor"), await staff(db, "editor"), await staff(db, "admin")];
});
afterAll(() => stop());
const reason = "ทดสอบระบบ";
const code = async (browser: Browser, method: string, path: string, body?: unknown) => (await browser.call(method, path, body)).error?.code;
const audits = (action: string, id: string) => db.collection("audit_log").find({ action, "target.id": new ObjectId(id) }).toArray();

test("the back office needs the role, and the second step only for those who turned it on", async () => {
  expect(await code(new Browser(), "GET", "admin/missions")).toBe("unauthenticated");
  expect(await code(await guest(), "GET", "admin/missions")).toBe("forbidden");
  const { browser, id, login } = await member(db);
  expect(await code(browser, "GET", "admin/missions")).toBe("forbidden");
  await db.collection("user_profile").updateOne({ _id: id }, { $set: { role: "editor" } });
  await browser.ok("GET", "admin/missions"); // the second step is optional
  const { totpURI, backupCodes } = await browser.ok<{ totpURI: string; backupCodes: string[] }>("POST", "auth/two-factor/enable", { password: login.password });
  await browser.ok("GET", "admin/missions"); // not on until a first code is entered
  await browser.ok("POST", "auth/two-factor/verify-totp", { code: totp(totpURI) });
  await browser.ok("GET", "admin/missions");
  expect(await code(browser, "GET", "admin/players")).toBe("forbidden"); // Admin only

  // A session that began without a code, as after signing in with Google.
  await db.collection("session").updateMany({ userId: (await db.collection("user").findOne({ email: login.email }))!._id }, { $set: { twoFactorVerified: false } });
  expect(await code(browser, "GET", "admin/missions")).toBe("two_factor_required");
  for (const path of ["disable", "generate-backup-codes", "get-totp-uri"]) {
    expect((await browser.call("POST", `auth/two-factor/${path}`, { password: login.password })).status).toBe(403);
  }
  wait(61_000);
  const right = totp(totpURI);
  expect(await code(browser, "POST", "admin/verify", { code: right === "000000" ? "000001" : "000000" })).toBe("wrong_code");
  await browser.ok("POST", "admin/verify", { code: right });
  await browser.ok("GET", "admin/missions");
  await db.collection("session").updateMany({}, [{ $set: { twoFactorVerified: { $cond: [{ $eq: ["$userId", (await db.collection("user").findOne({ email: login.email }))!._id] }, false, "$twoFactorVerified"] } } }]);
  await browser.ok("POST", "admin/verify", { backup_code: backupCodes[0] });
  await browser.ok("GET", "admin/missions");
  // Signing in by email stops half-way until the code is entered.
  const other = new Browser();
  expect(await other.ok("POST", "auth/sign-in/email", login)).toMatchObject({ twoFactorRedirect: true });
  expect(await code(other, "GET", "me")).toBe("unauthenticated");
  await other.ok("POST", "auth/two-factor/verify-totp", { code: totp(totpURI) });
  await other.ok("GET", "admin/missions");
  // Turned off again, a password is enough.
  await other.ok("POST", "auth/two-factor/disable", { password: login.password });
  const later = new Browser();
  await later.ok("POST", "auth/sign-in/email", login);
  await later.ok("GET", "admin/missions");
});

test("a mission is written, tried, reviewed by someone else and played", async () => {
  const stage = await stageId(ed.browser);
  const { items } = await ed.browser.ok<any>("GET", `admin/missions?stage_id=${stage}`);
  expect(items).toHaveLength(2);
  const sample = (await ed.browser.ok<any>("GET", `admin/missions/${items[0].id}`)).versions[0];
  expect(sample.steps[0].grading_data.accepted).toBeDefined();

  const made = await ed.browser.ok<any>("POST", "admin/missions", { stage_id: stage, title: "ชุดที่ 3", steps: sample.steps.slice(0, 9) });
  expect(made.versions[0].problems).toContain("ต้องมี 10 ขั้น แต่มี 9");
  const path = `admin/missions/${made.id}`;
  expect(await code(ed.browser, "POST", `${path}/submit`)).toBe("content_invalid");
  expect(await code(ed.browser, "PATCH", path, { steps: [{ ...sample.steps[0], public_data: { $where: 1 } }] })).toBe("invalid_input");
  const stale = made.versions[0].updated_at;
  wait(1000);
  await ed.browser.ok("PATCH", path, { steps: sample.steps, base_updated_at: stale });
  expect(await code(ed2.browser, "PATCH", path, { steps: [], base_updated_at: stale })).toBe("stale");
  const answer = sample.steps[0].grading_data.solution_canvas;
  expect(await ed.browser.ok("POST", `${path}/playtest`, { step_no: 1, answer })).toMatchObject({ is_correct: true });

  const versionId = made.versions[0].id;
  await ed.browser.ok("POST", `${path}/submit`);
  expect(await code(ed.browser, "PATCH", path, { steps: [] })).toBe("wrong_status");
  expect(await code(ed.browser, "POST", `admin/reviews/${versionId}/approve`)).toBe("own_work");
  const returned = await ed2.browser.ok<any>("POST", `admin/reviews/${versionId}/reject`, { comment: "คำอธิบายสั้นไป" });
  expect(returned.review_notes[0].comment).toBe("คำอธิบายสั้นไป");
  // Whoever helped to write it cannot approve it either, even when someone else edits last.
  await ed2.browser.ok("PATCH", path, { dataset: { a: 1 } });
  await ed.browser.ok("PATCH", path, { dataset: { a: 2 } });
  await ed.browser.ok("POST", `${path}/submit`);
  expect(await code(ed2.browser, "POST", `admin/reviews/${versionId}/approve`)).toBe("own_work");
  expect((await admin.browser.ok<any>("GET", "admin/reviews")).items).toMatchObject([{ id: versionId, can_review: true }]);
  const live = await admin.browser.ok<any>("POST", `admin/reviews/${versionId}/approve`);
  expect(live.current_version_id).toBe(versionId);
  expect(await audits("mission.approve", versionId)).toHaveLength(1);

  // Editing a published mission leaves it in play and starts version 2.
  const edited = await ed.browser.ok<any>("PATCH", path, { dataset: { a: 3 } });
  expect(edited.versions.map((v: any) => [v.version_no, v.status])).toEqual([[2, "draft"], [1, "published"]]);
  expect(await code(ed.browser, "DELETE", path, { reason })).toBe("wrong_status");
  await ed.browser.ok("POST", `${path}/retire`, { reason });
  expect(await code(ed.browser, "POST", `admin/missions/${items[0].id}/retire`, { reason })).toBe("stage_minimum");
  await ed.browser.ok("DELETE", path, { reason });
  expect(await code(ed.browser, "GET", path)).toBe("not_found");
  await admin.browser.ok("POST", `admin/deleted/missions/${made.id}/restore`, { reason });
  expect(await ed.browser.ok("GET", path)).toMatchObject({ current_version_id: null });
});

test("scenes are checked before they are published, and each stage has one", async () => {
  const stage = await stageId(ed.browser, 2);
  const object = (id: string) => ({ id, x: 1, y: 2 });
  const scene = { stage_id: stage, map_file: "/maps/a.json", objects: ["a", "b", "c", "d"].map(object), clue_binding: { a: 1, b: 2, c: 3 }, spawn_sets: [{}, {}, {}] };
  const bad = await ed.browser.ok<any>("POST", "admin/scenes", scene);
  expect((await ed.browser.call("POST", `admin/scenes/${bad.id}/publish`)).error).toMatchObject({ code: "content_invalid", details: { problems: ["ต้องมีของหลอก 2 ถึง 3 ชิ้น แต่มี 1"] } });
  expect(await code(ed.browser, "POST", "admin/scenes", { ...scene, map_file: "javascript:alert(1)" })).toBe("invalid_input");
  await ed.browser.ok("PATCH", `admin/scenes/${bad.id}`, { objects: ["a", "b", "c", "d", "e"].map(object) });
  await ed.browser.ok("POST", `admin/scenes/${bad.id}/publish`);
  expect(await db.collection("scene_version").countDocuments({ stage_id: new ObjectId(stage), status: "published" })).toBe(1);
  expect(await code(ed.browser, "PATCH", `admin/scenes/${bad.id}`, { map_file: "/x" })).toBe("wrong_status");
  expect(await code(ed.browser, "DELETE", `admin/scenes/${bad.id}`, { reason })).toBe("wrong_status");
});

test("worlds, stages, clues, badges and achievements keep their rules", async () => {
  const stage = await stageId(ed.browser);
  const { items: worlds } = await ed.browser.ok<any>("GET", "admin/worlds");
  expect(await code(ed.browser, "DELETE", `admin/worlds/${worlds[0].id}`, { reason })).toBe("in_use");
  expect((await ed.browser.call("POST", "admin/worlds", { code: "copilot", name: "Copilot", order_no: 1 })).error).toMatchObject({ code: "duplicate", details: { fields: ["order_no"] } });
  expect(await code(ed.browser, "PATCH", `admin/stages/${stage}`, { step_count: 12 })).toBe("in_use");
  const clue = (await ed.browser.ok<any>("GET", `admin/clues?stage_id=${stage}`)).items[0];
  expect((await ed.browser.ok<any>("PATCH", `admin/clues/${clue.id}`, { body: "ข้อความใหม่" })).body).toBe("ข้อความใหม่");
  expect(await code(ed.browser, "PATCH", `admin/clues/${clue.id}`, {})).toBe("invalid_input");
  expect(await code(ed.browser, "GET", "admin/nothing")).toBe("not_found");
  expect(await code(ed.browser, "GET", "admin/badges")).toBe("forbidden");

  const line = await ed.browser.ok<any>("POST", "admin/mascot-lines", { moment: "idle", mood: "happy", body: "สวัสดีใหม่" });
  await ed.browser.ok("POST", `admin/mascot-lines/${line.id}/publish`);
  expect((await ed.browser.ok<any>("GET", "mascot-lines")).lines.some((l: any) => l.body === "สวัสดีใหม่")).toBe(true);

  const badges = [];
  for (const name of ["ก", "ข", "ค"]) badges.push(await admin.browser.ok<any>("POST", "admin/badges", { name, description: "x", image_file: null }));
  const goal = {
    name: "ใหม่", metric: "stages_passed", bronze_target: 1, silver_target: 2, gold_target: 3,
    bronze_badge_id: badges[0].id, silver_badge_id: badges[1].id, gold_badge_id: badges[2].id,
  };
  expect(await code(admin.browser, "POST", "admin/achievements", { ...goal, silver_target: 1 })).toBe("invalid_input");
  const added = await admin.browser.ok<any>("POST", "admin/achievements", goal);
  expect(await code(admin.browser, "DELETE", `admin/badges/${badges[0].id}`, { reason })).toBe("in_use");

  // Counted from history by the job once it is published.
  const { browser, id } = await member(db);
  await skipRun(browser, stage);
  await playRound(db, browser, stage, 6);
  await admin.browser.ok("POST", `admin/achievements/${added.id}/publish`);
  expect(await code(admin.browser, "PATCH", `admin/achievements/${added.id}`, { metric: "bosses_won" })).toBe("wrong_status");
  const job = () => new Browser().call<any>("GET", "jobs/count-achievements", undefined, { authorization: "Bearer cron" });
  expect((await job()).body).toMatchObject({ failed: 0 });
  expect(await db.collection("user_badge").countDocuments({ user_id: id, badge_id: new ObjectId(badges[0].id) })).toBe(1);
  expect((await job()).body.done).toBe(0);
});

test("deleted rows come back only when nothing is in their way", async () => {
  const world = await ed.browser.ok<any>("POST", "admin/worlds", { code: "copilot", name: "Copilot", order_no: 9 });
  const stage = await ed.browser.ok<any>("POST", "admin/stages", { world_id: world.id, order_no: 1, is_boss: false, step_count: 10 });
  await ed.browser.ok("DELETE", `admin/stages/${stage.id}`, { reason });
  await ed.browser.ok("DELETE", `admin/worlds/${world.id}`, { reason });
  await ed.browser.ok("POST", "admin/worlds", { code: "copilot", name: "Copilot 2", order_no: 9 });
  expect(await code(ed.browser, "GET", "admin/deleted?type=worlds")).toBe("forbidden");
  expect((await admin.browser.ok<any>("GET", `admin/deleted?type=worlds&deleted_by=${ed.id}`)).items).toMatchObject([{ id: world.id, deleted_by: ed.id.toHexString() }]);
  const restore = (type: string, id: string, values?: object) => admin.browser.call("POST", `admin/deleted/${type}/${id}/restore`, { reason, ...(values ? { values } : {}) });
  expect((await restore("stages", stage.id)).error?.code).toBe("parent_deleted");
  expect((await restore("worlds", world.id)).error?.code).toBe("duplicate");
  expect((await restore("worlds", world.id, { code: "copilot-old", order_no: 10 })).status).toBe(200);
  expect((await restore("worlds", world.id)).error?.code).toBe("wrong_status");
  expect((await restore("stages", stage.id)).status).toBe(200);
  expect(await audits("world.restore", world.id)).toMatchObject([{ reason, actor_id: admin.id }]);

  const gone = await member(db);
  await gone.browser.ok("DELETE", "me");
  expect((await admin.browser.ok<any>("GET", "admin/deleted?type=players")).items.map((p: any) => p.id)).toContain(gone.me.id);
  expect((await restore("players", gone.me.id)).status).toBe(200);
  expect(await db.collection("user_profile").findOne({ _id: gone.id })).toMatchObject({ deleted_at: null, erase_due_at: null });
  await new Browser().ok("POST", "auth/sign-in/email", gone.login);
});

// ---- Excel ----
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
function workbook(rows: (string | number)[][], extra = ""): FormData {
  const cell = (value: string | number, r: number, c: number) => {
    const at = `${String.fromCharCode(65 + c)}${r + 1}`;
    return typeof value === "number" ? `<c r="${at}"><v>${value}</v></c>` : `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
  };
  const ns = "http://schemas.openxmlformats.org";
  const file = zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="a" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0"?><Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("")}${extra}</sheetData></worksheet>`),
  });
  const form = new FormData();
  form.set("file", new File([file as Uint8Array<ArrayBuffer>], "โจทย์.xlsx"));
  return form;
}
const HEADER = ["world", "stage", "type", "difficulty", "question", "options", "answer", "explanation", "time_limit"];

test("an Excel file is checked row by row and used only after confirmation", async () => {
  const good = [
    ["Power BI", 4, "เลือกคำตอบ", "กลาง", "ควรใช้กราฟใด", "กราฟเส้น; กราฟวงกลม; การ์ด", "กราฟเส้น", "เห็นแนวโน้มชัด", 75],
    ["power-bi", 4, "เติมสูตร", "ยาก", "รวมยอดขาย", "", "SUM(Sales[Amount])\nSUMX(Sales, Sales[Amount])", "รวมทั้งคอลัมน์", ""],
  ];
  const first = await ed.browser.ok<any>("POST", "admin/imports", workbook([HEADER, ...good, ["Excel", 9, "เดา", "กลาง", "?", "", "x", "y", ""], ["Power BI", 1, "เติมสูตร", "ง่าย", "?", "", "SUM(", "y", ""]]));
  expect(first.errors.map((e: any) => [e.row_no, e.column])).toEqual([[4, "world"], [4, "type"], [5, "answer"]]);
  expect(await code(ed.browser, "POST", `admin/imports/${first.id}/confirm`)).toBe("content_invalid");
  await ed.browser.ok("POST", `admin/imports/${first.id}/cancel`);

  const batch = await ed.browser.ok<any>("POST", "admin/imports", workbook([HEADER, ...good]));
  expect(batch.errors).toEqual([]);
  const steps = `admin/imports/steps?stage_id=${await stageId(ed.browser, 4)}`;
  expect((await ed.browser.ok<any>("GET", steps)).items).toHaveLength(0);
  await ed.browser.ok("POST", `admin/imports/${batch.id}/confirm`);
  expect(await code(ed.browser, "POST", `admin/imports/${batch.id}/confirm`)).toBe("wrong_status");
  const { items } = await ed.browser.ok<any>("GET", steps);
  expect(items.map((row: any) => [row.step.type, row.step.time_limit_s])).toEqual([["choose", 75], ["formula", 120]]);
  expect(items[1].step.public_data).toMatchObject({ language: "dax" });
  expect(items[1].step.public_data.functions).toEqual(expect.arrayContaining(["SUM", "SUMX"]));
  expect((await ed.browser.ok<any>("GET", "admin/imports")).items[0]).toMatchObject({ row_count: 2, error_count: 0 });

  const refused = async (form: FormData) => (await ed.browser.call("POST", "admin/imports", form)).status;
  expect(await refused(workbook([["world", "stage"], ["Power BI", 1]]))).toBe(422);
  expect(await refused(workbook([HEADER], `<row r="1048576"><c r="XFD1048576"><v>1</v></c></row>`))).toBe(422);
  const text = new FormData();
  text.set("file", new File(["not a workbook"], "a.xlsx"));
  expect(await refused(text)).toBe(422);
});
