import "server-only";
import { randomInt } from "node:crypto";
import { strFromU8, unzipSync, zipSync } from "fflate";
import type { ObjectId } from "mongodb";
import { readSheet } from "read-excel-file/node";
import type { Player } from "../auth/player.ts";
import type { Difficulty, ImportBatch, ImportRow, Stage, World } from "../data/rows.ts";
import type { Data } from "../data/table.ts";
import { FormulaError, functionsIn } from "../grading/formula.ts";
import { stepProblems } from "../grading/steps.ts";
import { ApiError, conflict, invalid, notFound } from "../http/errors.ts";
import { audit, choiceParam, idParam, page, view } from "./common.ts";

// The design allows 5 MB, but Vercel refuses request bodies over 4.5 MB before they reach this code.
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 40 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 100;

const REQUIRED = ["world", "stage", "type", "difficulty", "question", "answer", "explanation"] as const;
const COLUMNS = [...REQUIRED, "options", "time_limit", "reference_url"] as const;
type Column = (typeof COLUMNS)[number];
type RowError = ImportBatch["errors"][number];

const TYPES: Record<string, "choose" | "formula"> = { "เลือกคำตอบ": "choose", choose: "choose", "เติมสูตร": "formula", formula: "formula" };
const DIFFICULTIES: Record<string, Difficulty> = { "ง่าย": "easy", easy: "easy", "กลาง": "medium", medium: "medium", "ยาก": "hard", hard: "hard" };
const SECONDS: Record<Difficulty, number> = { easy: 60, medium: 90, hard: 120 };
/** Offered next to the functions of the answer, so that the list does not give it away. */
const COMMON = { dax: ["SUM", "AVERAGE", "COUNT", "CALCULATE"], powerfx: ["If", "Filter", "Sum", "LookUp"] };
const LIMITS: Partial<Record<Column, number>> = { question: 2000, explanation: 4000, answer: 5000, options: 5000, reference_url: 500 };

const badFile = (message: string) => invalid(message, { field: "file" });

/** Repacks the file after checking its real size, so that a small file cannot unpack into gigabytes. */
function safeWorkbook(bytes: Uint8Array): Uint8Array {
  let total = 0;
  let count = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: ({ originalSize }) => {
        total += originalSize;
        if (++count > 500 || total > MAX_UNPACKED_BYTES) throw badFile("ไฟล์มีข้อมูลมากเกินไป");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw badFile("เปิดไฟล์ไม่ได้ ต้องเป็นไฟล์ .xlsx");
  }
  if (!files["xl/workbook.xml"]) throw badFile("ไฟล์นี้ไม่ใช่ Excel แบบ .xlsx");
  for (const [name, content] of Object.entries(files)) {
    if (!name.startsWith("xl/worksheets/") || !name.endsWith(".xml")) continue;
    // One cell in the last corner of a sheet would otherwise create billions of empty ones.
    for (const [, letters, row] of strFromU8(content).matchAll(/\br=["']([A-Z]+)(\d+)["']/g)) {
      const column = [...letters!].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
      if (column > MAX_COLUMNS || Number(row) > 10_000) throw badFile("มีข้อมูลอยู่ไกลเกินตาราง ลบแถวหรือคอลัมน์ที่ไม่ใช้ก่อน");
    }
  }
  return zipSync(files, { level: 0 });
}

const words = (value: unknown): string => (value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value)).trim();
const lines = (value: string): string[] => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

interface Places { worlds: World[]; stages: Stage[] }

function readRow(cells: Record<Column, string>, row_no: number, { worlds, stages }: Places): { row?: ImportRow; errors: RowError[] } {
  const errors: RowError[] = [];
  const fail = (column: Column, message: string) => void errors.push({ row_no, column, message });
  for (const column of REQUIRED) if (!cells[column]) fail(column, "ต้องใส่ค่า");
  for (const [column, max] of Object.entries(LIMITS)) if (cells[column as Column].length > max) fail(column as Column, `ยาวได้ไม่เกิน ${max} ตัวอักษร`);

  const world = worlds.find((w) => same(w.name, cells.world) || same(w.code, cells.world));
  if (cells.world && !world) fail("world", `ไม่มีโลกนี้ ใช้ได้: ${worlds.map((w) => w.name).join(", ")}`);
  const stage = world && stages.find((s) => s.world_id.equals(world._id)
    && (/^(boss|บอส)$/i.test(cells.stage) ? s.is_boss : String(s.order_no) === cells.stage));
  if (world && cells.stage && !stage) fail("stage", "ไม่มีด่านนี้ในโลกที่เลือก");
  const type = TYPES[cells.type.toLowerCase()];
  if (cells.type && !type) fail("type", "ต้องเป็น เลือกคำตอบ หรือ เติมสูตร");
  const difficulty = DIFFICULTIES[cells.difficulty.toLowerCase()];
  if (cells.difficulty && !difficulty) fail("difficulty", "ต้องเป็น ง่าย กลาง หรือ ยาก");
  const seconds = cells.time_limit ? Number(cells.time_limit) : difficulty && SECONDS[difficulty];
  if (cells.time_limit && !(Number.isInteger(seconds) && seconds! >= 10 && seconds! <= 600)) fail("time_limit", "ต้องเป็นจำนวนเต็ม 10 ถึง 600 วินาที");
  if (cells.reference_url && !(/^https:\/\//i.test(cells.reference_url) && URL.canParse(cells.reference_url))) fail("reference_url", "ต้องเป็นลิงก์ https");
  if (type === "formula" && cells.options) fail("options", "ใช้เฉพาะแบบเลือกคำตอบ");
  if (type === "choose" && !cells.options) fail("options", "ต้องใส่ตัวเลือก");
  if (errors.length || !world || !stage || !type || !difficulty) return { errors };

  let content: Pick<ImportRow["step"], "public_data" | "grading_data">;
  if (type === "choose") {
    const labels = cells.options.split(/[;\n]/).map((label) => label.trim()).filter(Boolean);
    if (new Set(labels.map((label) => label.toLowerCase())).size !== labels.length) fail("options", "ตัวเลือกซ้ำกัน");
    if (labels.length < 2 || labels.length > 10) fail("options", "ต้องมี 2 ถึง 10 ตัวเลือก คั่นด้วย ;");
    if (!labels.some((label) => same(label, cells.answer))) fail("answer", "ต้องตรงกับตัวเลือกข้อใดข้อหนึ่ง");
    if (errors.length) return { errors };
    // Numbered at random: authors tend to write the right option first, and players can see the ids.
    const ids = labels.map((_, i) => `o${i + 1}`);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    const options = labels.map((label, i) => ({ id: ids[i]!, label }));
    const right = options.find((option) => same(option.label, cells.answer))!.id;
    content = {
      public_data: { type, prompt: cells.question, options },
      grading_data: { accepted: [right], solution_canvas: { choice: right }, explanation: cells.explanation },
    };
  } else {
    const language = world.code === "power-bi" ? "dax" : "powerfx";
    // One formula per line: a semicolon is part of Power Fx.
    const accepted = lines(cells.answer);
    let used: string[];
    try {
      used = accepted.flatMap((formula) => functionsIn(formula, language));
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      fail("answer", `สูตรผิด: ${error.message} (ตัวที่ ${error.position + 1})`);
      return { errors };
    }
    const functions = [...used, ...COMMON[language]].filter((name, i, all) => all.findIndex((other) => same(other, name)) === i);
    content = {
      public_data: { type, prompt: cells.question, language, functions: functions.sort() },
      grading_data: { accepted, solution_canvas: { formula: accepted[0]! }, explanation: cells.explanation },
    };
  }
  const step = { type, difficulty, time_limit_s: seconds!, ...content };
  for (const problem of stepProblems(step)) fail("answer", problem);
  if (errors.length) return { errors };
  return { errors, row: { row_no, stage_id: stage._id, world: world.name, stage: stage.order_no, reference_url: cells.reference_url || null, step } };
}

/** Reads and checks a workbook. The rows wait in `import_batch` until someone confirms them. */
export async function uploadImport(data: Data, actor: Player, request: Request, now: Date) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 10_000) throw badFile("ไฟล์ใหญ่ได้ไม่เกิน 4 MB");
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw badFile("ต้องส่งไฟล์ในช่อง file แบบ multipart/form-data");
  if (file.size > MAX_FILE_BYTES) throw badFile("ไฟล์ใหญ่ได้ไม่เกิน 4 MB");
  const workbook = safeWorkbook(new Uint8Array(await file.arrayBuffer()));
  const sheet = await readSheet(Buffer.from(workbook)).catch(() => {
    throw badFile("อ่านแผ่นงานแรกไม่ได้");
  }) as unknown[][];

  const header = (sheet[0] ?? []).map((cell) => words(cell).toLowerCase());
  const missing = REQUIRED.filter((column) => !header.includes(column));
  if (missing.length) throw invalid("แถวแรกต้องเป็นชื่อคอลัมน์ และขาดบางคอลัมน์", { field: "file", missing });
  const body = sheet.slice(1).map((cells, i) => ({ cells, row_no: i + 2 })).filter(({ cells }) => cells.some((cell) => words(cell)));
  if (!body.length) throw badFile("ไม่มีแถวข้อมูล");
  if (body.length > MAX_ROWS) throw badFile(`นำเข้าได้ครั้งละไม่เกิน ${MAX_ROWS} แถว`);

  const places = { worlds: await data.table("world").find(), stages: await data.table("stage").find() };
  const read = body.map(({ cells, row_no }) =>
    readRow(Object.fromEntries(COLUMNS.map((column) => [column, words(cells[header.indexOf(column)])])) as Record<Column, string>, row_no, places));
  const batch = await data.table("import_batch").insert({
    uploaded_by: actor.id, file_name: file.name.slice(0, 255) || "import.xlsx", rows: read.flatMap(({ row }) => row ?? []),
    errors: read.flatMap(({ errors }) => errors), status: "uploaded", confirmed_at: null,
  });
  await audit(data, actor, now, { action: "import.upload", table: "import_batch", id: batch._id, after: { rows: batch.rows.length, errors: batch.errors.length } });
  return view(batch);
}

export const listImports = (data: Data, url: URL) =>
  page(data.table("import_batch"), statusFilter(url), url, (batches) =>
    batches.map(({ rows, errors, ...batch }) => ({ ...view(batch), row_count: rows.length, error_count: errors.length })));
const statusFilter = (url: URL) => {
  const status = choiceParam(url, "status", ["uploaded", "confirmed", "cancelled"]);
  return status ? { status } : {};
};

export async function getImport(data: Data, id: ObjectId) {
  const batch = await data.table("import_batch").findOne({ _id: id });
  if (!batch) throw notFound("ชุดนำเข้านี้");
  return view(batch);
}

export async function decideImport(data: Data, actor: Player, id: ObjectId, decision: "confirm" | "cancel", now: Date) {
  return data.transaction(async (tx) => {
    const batch = await tx.table("import_batch").findOne({ _id: id });
    if (!batch) throw notFound("ชุดนำเข้านี้");
    if (batch.status !== "uploaded") throw conflict("wrong_status", "ชุดนี้ยืนยันหรือยกเลิกไปแล้ว");
    if (decision === "confirm" && batch.errors.length) throw new ApiError(422, "content_invalid", "ยังมีแถวที่ผิด แก้ไฟล์แล้วอัปโหลดใหม่", { errors: batch.errors });
    const change = decision === "confirm" ? { status: "confirmed", confirmed_at: now } : { status: "cancelled" };
    const row = await tx.table("import_batch").update({ _id: id, status: "uploaded" }, { $set: change });
    await audit(tx, actor, now, { action: `import.${decision}`, table: "import_batch", id, before: { status: "uploaded" }, after: change });
    return view(row!);
  });
}

/** Confirmed steps of one stage, for the mission builder to copy from. */
export async function importedSteps(data: Data, url: URL) {
  const stageId = idParam(url, "stage_id");
  if (!stageId) throw invalid("ต้องใส่ stage_id");
  const rows = await data.table("import_batch").aggregate<ImportRow & { import_id: ObjectId }>({ status: "confirmed", "rows.stage_id": stageId } as never, [
    { $sort: { confirmed_at: -1 } }, { $unwind: "$rows" }, { $match: { "rows.stage_id": stageId } }, { $limit: 500 },
    { $replaceWith: { $mergeObjects: ["$rows", { import_id: "$_id" }] } },
  ]);
  return { items: rows };
}
