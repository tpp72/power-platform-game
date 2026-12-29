export type World = {
  id: "power-bi" | "power-apps" | "power-automate";
  name: string;
  district: string;
  story: string;
  stages: string[];
  boss: string;
};

export const worlds: World[] = [
  {
    id: "power-bi",
    name: "Power BI",
    district: "ย่านหอดูข้อมูล",
    story: "จอทั้งย่านแสดงตัวเลขสับสน ช่วยจัดข้อมูลให้กลับมาอ่านรู้เรื่อง",
    stages: [
      "รู้จัก Power BI",
      "เตรียมข้อมูล",
      "Data model",
      "เลือก Visual",
      "DAX พื้นฐาน",
    ],
    boss: "วิเคราะห์รายงานที่มีจุดผิด",
  },
  {
    id: "power-apps",
    name: "Power Apps",
    district: "ย่านตลาด",
    story: "ร้านค้ายังจดทุกอย่างลงกระดาษ ช่วยสร้างแอปให้ขายของคล่องขึ้น",
    stages: [
      "รู้จัก Power Apps",
      "แหล่งข้อมูล",
      "หน้าจอและ Control",
      "Power Fx พื้นฐาน",
      "แชร์และสิทธิ์",
    ],
    boss: "แก้แอปที่ทำงานไม่ถูกต้อง",
  },
  {
    id: "power-automate",
    name: "Power Automate",
    district: "ย่านโรงงาน",
    story: "สายพานหยุดเพราะต้องทำทุกอย่างด้วยมือ ช่วยต่อ Flow ให้เดินเอง",
    stages: [
      "รู้จัก Flow",
      "Trigger",
      "Action และ Connector",
      "เงื่อนไขและ Loop",
      "จัดการข้อผิดพลาด",
    ],
    boss: "ซ่อม Flow ที่ล้มเหลว",
  },
];
