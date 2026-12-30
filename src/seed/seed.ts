import { createHash } from "node:crypto";
import { ObjectId, type Db, type Document } from "mongodb";
import { missionProblems } from "../server/grading/steps.ts";
import { sampleSteps } from "./missions.ts";

/** The same name always gives the same id, so running the seed again adds nothing twice. */
const idOf = (...parts: (string | number)[]) =>
  new ObjectId(createHash("sha256").update(`seed:${parts.join(":")}`).digest("hex").slice(0, 24));

const WORLDS = [["power-bi", "Power BI"], ["power-apps", "Power Apps"], ["power-automate", "Power Automate"]] as const;

/** Values from Requirement, sections 3.3 and 7. */
const RULES = {
  version_no: 1,
  points: { easy: 100, medium: 150, hard: 200, round_quarters: [4, 2, 1, 0] },
  bonuses: { first_pass: 100, first_three_stars: 100, first_boss_win: 500 },
  clue_prices: { "1": 100, "2": 100, "3": 150, "4": 150, "5": 200, boss: 300 },
  pass_rules: { normal: 6, boss: 11 },
  star_rules: { thresholds: [6, 8, 10] },
  levels: ([
    [1, "Beginner", 0, "Avatar เริ่มต้น"], [2, "Explorer", 1_000, "กรอบ Avatar แบบที่ 1"],
    [3, "Builder", 4_000, "เปิดโหมดทดลองอิสระในเฟส 2"], [4, "Maker", 10_000, "กรอบ Avatar แบบที่ 2"],
    [5, "Pro", 20_000, "ฉายาในโปรไฟล์"], [6, "Expert", 32_000, "กรอบ Avatar แบบที่ 3"],
    [7, "Champion", 45_000, "กรอบพิเศษคู่กับน้องนายน์"],
  ] as const).map(([level, name, min_points, perk]) => ({ level, name, min_points, perk })),
  active_from: new Date("2026-01-01T00:00:00Z"),
};

const ACHIEVEMENTS = [
  ["นักเดินทาง", "stages_passed", [1, 5, 15]], ["ผู้กู้เมือง", "bosses_won", [1, 2, 3]],
  ["ดาวเต็มฟ้า", "three_star_stages", [1, 5, 15]], ["นักสืบคำใบ้", "clues_found", [10, 30, 54]],
  ["มือแม่น", "best_streak", [5, 10, 15]], ["พึ่งตัวเอง", "no_purchase_passes", [1, 5, 15]],
] as const;
const TIERS = [["bronze", "ทองแดง"], ["silver", "เงิน"], ["gold", "ทอง"]] as const;

const MASCOT_LINES = [
  ["first_visit", "greeting", "สวัสดี เรานายน์ มาช่วยกันกู้เมืองแห่งข้อมูลกันเถอะ"],
  ["new_world", "excited", "เมืองนี้ทำงานซ้ำกันทั้งวันเลย ลองสร้าง Flow ช่วยเขากัน"],
  ["buy_clue", "thinking", "ลองดูว่าโจทย์อยากเห็นแนวโน้มหรือสัดส่วน"], ["correct", "happy", "ถูกต้อง ไปต่อกันเลย"],
  ["wrong", "encouraging", "เกือบแล้ว มาดูเหตุผลข้อนี้ด้วยกัน"], ["celebrate", "celebrating", "เย้ เมืองนี้กลับมาเดินได้แล้ว เราทำได้"],
  ["near_object", "curious", "แถวนี้เหมือนมีอะไรซ่อนอยู่ ลองดูรอบๆ กัน"], ["hit_trap", "surprised", "โอ๊ย ต้องดูทางให้ดีกว่านี้"],
] as const;

const CUTSCENES = [
  ["intro", "always", "บอสประจำเมืองออกมาแล้ว"], ["after_step_5", "advantage", "น้องนายน์ได้เปรียบ"],
  ["after_step_5", "disadvantage", "บอสยังแข็งแรงอยู่"], ["after_step_10", "advantage", "อีกนิดเดียวก็ชนะแล้ว"],
  ["after_step_10", "disadvantage", "ต้องตั้งใจกว่านี้"], ["ending", "passed", "กู้เมืองสำเร็จ"], ["ending", "failed", "ครั้งหน้าเอาใหม่"],
] as const;

/** Adds sample content for development. Rows that already exist are left as they are. Returns the number added. */
export async function seedDatabase(db: Db): Promise<number> {
  const now = new Date();
  let added = 0;
  const put = async (collection: string, _id: ObjectId, fields: Document) => {
    const row = { ...fields, created_at: now, updated_at: now, deleted_at: null, deleted_by: null };
    added += (await db.collection(collection).updateOne({ _id }, { $setOnInsert: row }, { upsert: true })).upsertedCount;
  };

  await put("rule_version", idOf("rules", 1), RULES);
  for (const [moment, mood, body] of MASCOT_LINES) await put("mascot_line", idOf("line", moment), { moment, mood, body, status: "published" });

  for (const [name, metric, targets] of ACHIEVEMENTS) {
    const badges: Document = {};
    for (const [tier, label] of TIERS) {
      const _id = idOf("badge", metric, tier);
      badges[`${tier}_badge_id`] = _id;
      await put("badge", _id, { name: `${name} ${label}`, description: `ได้จาก Achievement ${name}`, image_file: null, status: "published" });
    }
    await put("achievement", idOf("achievement", metric), {
      name, metric, bronze_target: targets[0], silver_target: targets[1], gold_target: targets[2], ...badges, status: "published",
    });
  }

  for (const [w, [code, name]] of WORLDS.entries()) {
    const world_id = idOf("world", code);
    await put("world", world_id, { code, name, order_no: w + 1 });
    for (let order_no = 1; order_no <= 6; order_no++) {
      const stage = { order_no, is_boss: order_no === 6, step_count: order_no === 6 ? 15 : 10 };
      const stage_id = idOf("stage", code, order_no);
      await put("stage", stage_id, { world_id, ...stage });
      for (let slot_no = 1; slot_no <= 3; slot_no++) {
        await put("clue", idOf("clue", code, order_no, slot_no), {
          stage_id, slot_no, body: `คำใบ้ตัวอย่างใบที่ ${slot_no} ของ ${name} ด่าน ${order_no}`,
        });
      }
      await put("scene_version", idOf("scene", code, order_no), {
        stage_id, version_no: 1, map_file: `/maps/${code}/${order_no}.json`,
        objects: Array.from({ length: 5 }, (_, i) => ({ id: `obj${i + 1}`, x: 160 + i * 192, y: 160 + (i % 2) * 224, kind: ["box", "sign", "bush"][i % 3] })),
        // Which objects hold a clue differs by stage, so nobody learns one pattern.
        clue_binding: Object.fromEntries([1, 2, 3].map((slot) => [`obj${((order_no + w + slot * 2) % 5) + 1}`, slot])),
        spawn_sets: [1, 2, 3].map((n) => ({
          bug: { id: `bug${n}`, path: [{ x: 200 * n, y: 320 }, { x: 200 * n + 120, y: 320 }] }, trap: { id: `trap${n}`, kind: "spike", x: 180 * n, y: 420 },
        })),
        status: "published",
      });
      if (stage.is_boss) {
        for (const [moment, condition, line] of CUTSCENES) {
          await put("cutscene", idOf("cutscene", code, moment, condition), { stage_id, moment, condition, frames: [], lines: [line], status: "published" });
        }
      }
      for (const [variant, story] of ["ร้านกาแฟ", "ร้านหนังสือ"].entries()) {
        const mission_id = idOf("mission", code, order_no, variant);
        const version_id = idOf("version", code, order_no, variant);
        const steps = sampleSteps(code, stage, variant);
        const problems = missionProblems(steps, stage.step_count);
        if (problems.length) throw new Error(`ภารกิจตัวอย่าง ${code} ด่าน ${order_no}: ${problems.join("; ")}`);
        await put("mission", mission_id, { stage_id, title: `ตัวอย่าง: ช่วย${story}`, current_version_id: version_id });
        await put("mission_version", version_id, {
          mission_id, version_no: 1, start_canvas: {}, dataset: { note: "ข้อมูลตัวอย่าง", rows: [{ month: "ม.ค.", sales: 1200 }, { month: "ก.พ.", sales: 1500 }] },
          status: "published", author_id: idOf("author"), reviewer_id: idOf("reviewer"), steps,
        });
      }
    }
  }
  return added;
}
