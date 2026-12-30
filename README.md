# เกม Power Platform กับน้องนายน์

Next.js, TypeScript และ MongoDB ในโปรเจกต์เดียว ตาม System Design ตอนนี้ฝั่ง Backend มี API ของผู้เล่นครบแล้ว ส่วนหน้าเว็บมีหน้าแรก

## ทีม Frontend เริ่มตรงนี้

`npm install` แล้ว `npm run dev:local` เปิดเกมทั้งระบบในเครื่องพร้อมข้อมูลตัวอย่าง ไม่ต้องมีรหัส Atlas จากนั้นอ่าน [docs/api.md](docs/api.md)

## เริ่มใช้กับ Atlas

1. `npm install`
2. คัดลอก `.env.example` เป็น `.env.local` แล้วใส่ Connection string ของ Atlas
3. `npm run db:setup` สร้างหรือปรับคอลเลกชัน กฎตรวจข้อมูล และดัชนี รันซ้ำได้ และไม่ลบข้อมูล
4. `npm run db:verify` ทดสอบกฎทุกข้อกับ Atlas ในฐานชั่วคราวชื่อ `check_…` แล้วลบฐานนั้นทิ้ง

`npm run db:seed` เพิ่มข้อมูลตัวอย่างในฐานที่ `.env.local` ชี้อยู่ รันซ้ำได้และไม่แก้แถวเดิม

`npm test` ทดสอบชุดเดียวกันในเครื่องด้วย MongoDB จำลอง ไม่แตะ Atlas ครั้งแรกจะดาวน์โหลด MongoDB ราว 740 MB

`npm run dev` เปิดเว็บที่ http://localhost:3000

## เอกสาร

- `docs/api.md` วิธีเรียก API สำหรับทีม Frontend
- `docs/admin-api.md` วิธีเรียก API หลังบ้าน และการตั้ง Admin คนแรก
- `docs/requirement.md`, `docs/system-design.md` และ `docs/status.md`
- `CLAUDE.md` กติกาและบริบทสำหรับ Claude Code

## ไฟล์หลัก

- `src/app/` หน้าเว็บและ API ของ Next.js
- `src/db/collections.ts` นิยามคอลเลกชัน กฎ และดัชนีทั้งหมด แก้ที่นี่แล้วรัน `db:setup`
- `src/server/` กติกาเกมทั้งหมด ใช้ที่เซิร์ฟเวอร์เท่านั้น อ่านและเขียนฐานข้อมูลผ่าน `src/server/data/table.ts`
- `src/shared/` ชนิดข้อมูลของ API และตัวเรียก API ที่หน้าเว็บใช้ได้
- `src/seed/` ข้อมูลตัวอย่าง
- `scheduler/` Cloudflare Worker ที่เรียกงานตามเวลาแบบถี่ Deploy แยกจากเว็บ
- `src/db/checks.ts` รายการทดสอบที่ใช้ทั้งในเครื่องและบน Atlas

## ข้อควรรู้

- โค้ดใน `src/db/` และ `src/server/` ใช้ที่เซิร์ฟเวอร์เท่านั้น ห้าม import จาก Client Component
- `db:setup` ไม่ลบดัชนีเก่าให้ แต่จะแจ้งชื่อดัชนีที่ไม่อยู่ในโค้ด
- การเปลี่ยนกฎไม่ตรวจข้อมูลเดิมย้อนหลัง แถวเดิมที่ผิดกฎใหม่จะแก้ไขไม่ได้จนกว่าจะปรับให้ถูก
- ห้ามส่ง `steps.grading_data` ของ `mission_version` ให้เบราว์เซอร์
