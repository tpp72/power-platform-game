import type { Difficulty, MissionStep } from "../server/data/rows.ts";

/** Sample steps for development. The real missions are written and reviewed by the content team. */
type Draft = Pick<MissionStep, "type" | "public_data" | "grading_data">;
type Part = [id: string, kind: string, label: string];

const place = (prompt: string, slot: string, right: Part, ...wrong: Part[]): Draft => ({
  type: "place",
  public_data: {
    type: "place", prompt, slots: [{ id: "s1", label: slot }],
    components: [right, ...wrong].map(([id, kind, label]) => ({ id, kind, label })),
  },
  grading_data: {
    accepted: [{ s1: right[0] }], solution_canvas: { s1: right[0] }, explanation: `ช่อง ${slot} ต้องใช้ ${right[2]}`,
  },
});
const fix = (prompt: string, slots: [string, string], right: [Part, Part]): Draft => {
  const [a, b] = right;
  return {
    type: "fix",
    public_data: {
      type: "fix", prompt, slots: [{ id: "s1", label: slots[0] }, { id: "s2", label: slots[1] }],
      components: right.map(([id, kind, label]) => ({ id, kind, label })), initial: { s1: b[0], s2: a[0] },
    },
    grading_data: {
      accepted: [{ s1: a[0], s2: b[0] }], solution_canvas: { s1: a[0], s2: b[0] },
      explanation: `ของเดิมสลับกัน ต้องเป็น ${a[2]} แล้วตามด้วย ${b[2]}`,
    },
  };
};
const set = (prompt: string, label: string, options: [string, string][], right: string): Draft => ({
  type: "set",
  public_data: {
    type: "set", prompt, fields: [{ id: "f1", label, input: "choice", options: options.map(([id, text]) => ({ id, label: text })) }],
  },
  grading_data: {
    accepted: [{ f1: right }], solution_canvas: { f1: right }, explanation: `${label} ต้องเป็น ${options.find(([id]) => id === right)![1]}`,
  },
});
const formula = (prompt: string, language: "dax" | "powerfx", functions: string[], accepted: string[], pieces: string[], name?: string): Draft => ({
  type: "formula",
  public_data: { type: "formula", prompt, language, functions, pieces, ...(name ? { name } : {}) },
  grading_data: { accepted, solution_canvas: { formula: accepted[0] }, explanation: `สูตรที่ใช้ได้คือ ${accepted[0]}` },
});
const choose = (prompt: string, options: [string, string][], right: string, explanation: string): Draft => ({
  type: "choose",
  public_data: { type: "choose", prompt, options: options.map(([id, label]) => ({ id, label })) },
  grading_data: { accepted: [right], solution_canvas: { choice: right }, explanation },
});

const BANK: Record<string, Draft[]> = {
  "power-bi": [
    place("แสดงแนวโน้มยอดขายรายเดือน", "Visual", ["c4", "line_chart", "กราฟเส้น"], ["c1", "pie_chart", "กราฟวงกลม"], ["c7", "card", "การ์ด"]),
    place("แสดงยอดขายรวมเป็นตัวเลขเดียว", "Visual", ["c3", "card", "การ์ด"], ["c8", "line_chart", "กราฟเส้น"], ["c5", "table", "ตาราง"]),
    set("ตั้งแกน X ให้เห็นยอดขายตามเวลา", "แกน X", [["o2", "เดือน"], ["o5", "ชื่อสินค้า"], ["o1", "ยอดขาย"]], "o2"),
    place("ให้ผู้ใช้เลือกดูทีละภูมิภาค", "ตัวกรอง", ["c6", "slicer", "Slicer"], ["c2", "image", "รูปภาพ"], ["c9", "card", "การ์ด"]),
    formula("เขียน Measure รวมยอดขาย", "dax", ["SUM", "AVERAGE", "COUNT"], ["SUM(Sales[Amount])"], ["SUM", "AVERAGE", "Sales[Amount]", "Sales[Date]"], "ยอดขายรวม"),
    place("เชื่อมตารางยอดขายกับตารางสินค้า", "ฟิลด์ที่ใช้เชื่อม", ["c5", "field", "ProductID"], ["c1", "field", "Amount"], ["c8", "field", "Date"]),
    fix("รายงานวางฟิลด์สลับแกนกัน", ["แกน X", "แกน Y"], [["c7", "field", "เดือน"], ["c3", "field", "ยอดขาย"]]),
    choose("ควรใช้กราฟใดเทียบยอดขายของ 5 สาขา", [["o3", "กราฟแท่ง"], ["o1", "กราฟเส้น"], ["o4", "การ์ด"]], "o3", "กราฟแท่งเทียบค่าระหว่างกลุ่มได้ชัด"),
    place("ลบแถวที่ซ้ำก่อนนำเข้าข้อมูล", "ขั้นตอน", ["c2", "remove_duplicates", "Remove duplicates"], ["c6", "rename", "Rename"], ["c4", "add_index", "Add index"]),
    place("แสดงสัดส่วนยอดขายของ 3 หมวด", "Visual", ["c9", "pie_chart", "กราฟวงกลม"], ["c2", "table", "ตาราง"], ["c5", "slicer", "Slicer"]),
  ],
  "power-apps": [
    place("แสดงรายการสินค้าทั้งหมดบนหน้าจอ", "Control", ["c4", "gallery", "Gallery"], ["c1", "button", "Button"], ["c7", "text_input", "Text input"]),
    place("ให้ลูกค้าพิมพ์ชื่อของตนเอง", "Control", ["c3", "text_input", "Text input"], ["c8", "label", "Label"], ["c5", "gallery", "Gallery"]),
    set("เลือกแหล่งข้อมูลของ Gallery", "Items", [["o2", "Products"], ["o5", "Color.Red"], ["o1", "Screen1"]], "o2"),
    place("ให้ผู้ใช้กดเพื่อบันทึกคำสั่งซื้อ", "Control", ["c6", "button", "Button"], ["c2", "image", "Image"], ["c9", "label", "Label"]),
    formula("เขียนสูตร OnSelect ให้ไปหน้าตะกร้า", "powerfx", ["Navigate", "Back", "Patch"], ["Navigate(CartScreen)", "Navigate(CartScreen, ScreenTransition.None)"], ["Navigate", "Back", "CartScreen", "HomeScreen"]),
    place("เก็บข้อมูลคำสั่งซื้อที่แชร์กันทั้งร้าน", "แหล่งข้อมูล", ["c5", "dataverse", "ตาราง Dataverse"], ["c1", "variable", "ตัวแปร"], ["c8", "media", "ไฟล์ภาพ"]),
    fix("แอปผูกคุณสมบัติสลับกัน", ["Text", "OnSelect"], [["c7", "value", "ชื่อสินค้า"], ["c3", "action", "เพิ่มลงตะกร้า"]]),
    choose("ให้พนักงานเปิดแอปได้แต่แก้แอปไม่ได้ ควรให้สิทธิ์ใด", [["o3", "User"], ["o1", "Co-owner"], ["o4", "Environment admin"]], "o3", "สิทธิ์ User เปิดใช้แอปได้ แต่แก้ไขไม่ได้"),
    place("ให้ลูกค้าเลือกวันรับของ", "Control", ["c2", "date_picker", "Date picker"], ["c6", "slider", "Slider"], ["c4", "icon", "Icon"]),
    place("กรอกข้อมูลลูกค้าหลายช่องในครั้งเดียว", "Control", ["c9", "edit_form", "Edit form"], ["c2", "label", "Label"], ["c5", "timer", "Timer"]),
  ],
  "power-automate": [
    place("แจ้งทีมเมื่อหัวเรื่องมีคำว่า สั่งซื้อ", "หลังเงื่อนไขเป็นจริง", ["c7", "post_message", "ส่งข้อความ"], ["c2", "create_item", "สร้างรายการ"], ["c9", "delay", "หน่วงเวลา"]),
    place("เริ่ม Flow เมื่อมีอีเมลเข้า", "Trigger", ["c3", "email_arrives", "เมื่ออีเมลเข้า"], ["c8", "recurrence", "ตามเวลา"], ["c5", "button", "กดปุ่มเอง"]),
    set("ตั้งให้ Flow ทำงานทุกวัน", "ความถี่", [["o2", "Day"], ["o5", "Minute"], ["o1", "Month"]], "o2"),
    place("ทำงานต่างกันตามยอดสั่งซื้อ", "Control", ["c6", "condition", "Condition"], ["c2", "compose", "Compose"], ["c9", "terminate", "Terminate"]),
    formula("เขียนเงื่อนไขยอดมากกว่า 1000 และสถานะเป็น New", "powerfx", ["And"], ['Amount > 1000 && Status = "New"'], ["Amount > 1000", "&&", 'Status = "New"']),
    place("ทำซ้ำกับสินค้าทุกชิ้นในรายการ", "Control", ["c5", "apply_to_each", "Apply to each"], ["c1", "delay", "หน่วงเวลา"], ["c8", "condition", "Condition"]),
    fix("Flow ส่งอีเมลก่อนได้ข้อมูล", ["ขั้นที่ 1", "ขั้นที่ 2"], [["c7", "get_items", "ดึงข้อมูล"], ["c3", "send_email", "ส่งอีเมล"]]),
    choose("งานสรุปทุกเช้าวันจันทร์ควรใช้ Trigger แบบใด", [["o3", "ตามเวลา"], ["o1", "กดปุ่มเอง"], ["o4", "เมื่ออีเมลเข้า"]], "o3", "งานที่เกิดตามรอบเวลาใช้ Trigger แบบตามเวลา"),
    place("บันทึกคำสั่งซื้อลงรายการ", "Action", ["c2", "create_item", "สร้างรายการ"], ["c6", "delete_item", "ลบรายการ"], ["c4", "get_item", "อ่านรายการ"]),
    place("ให้หัวหน้าอนุมัติก่อนสั่งซื้อ", "Action", ["c9", "approval", "เริ่มการอนุมัติ"], ["c2", "delay", "หน่วงเวลา"], ["c5", "compose", "Compose"]),
  ],
};
const SECONDS: Record<Difficulty, number> = { easy: 60, medium: 90, hard: 120 };

/** Two missions of one stage use the same steps in another order, so consecutive rounds differ. */
export function sampleSteps(world: string, stage: { order_no: number; is_boss: boolean; step_count: number }, variant: number): MissionStep[] {
  const bank = BANK[world]!;
  const dragOnly = bank.filter((step) => step.type === "place" || step.type === "fix");
  return Array.from({ length: stage.step_count }, (_, i): MissionStep => {
    // Extra boss steps are drag and drop, which keeps multiple choice within its limit.
    const step = i < bank.length ? bank[(i + variant * 5) % bank.length]! : dragOnly[(i + variant) % dragOnly.length]!;
    const difficulty: Difficulty = stage.is_boss ? (i < 5 ? "medium" : "hard")
      : stage.order_no <= 2 ? "easy" : stage.order_no <= 4 ? "medium" : "hard";
    return { step_no: i + 1, difficulty, time_limit_s: SECONDS[difficulty], ...step };
  });
}
