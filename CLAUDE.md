@AGENTS.md

# เกม Power Platform กับน้องนายน์

เกม 2D บนเว็บสำหรับบุคคลทั่วไป สอน Power BI, Power Apps และ Power Automate ผู้ใช้สื่อสารเป็นภาษาไทย ให้ตอบเป็นภาษาไทย

## อ่านก่อนเริ่มงาน

- `docs/requirement.md` เกมต้องทำอะไร และกติกาทั้งหมด
- `docs/system-design.md` ออกแบบอย่างไร: ฐานข้อมูล (3), ลำดับงาน (4), API (6), แต้ม (7), ความปลอดภัย (8)
- `docs/api.md` API ที่มีแล้วและวิธีเรียก แก้ API เมื่อใดต้องแก้ไฟล์นี้และ `src/shared/api-types.ts` ด้วย
- `docs/admin-api.md` API หลังบ้าน คู่กับ `src/shared/admin-types.ts`
- `docs/status.md` ทำถึงไหน อะไรค้าง และเรื่องที่ยังไม่ได้ตัดสินใจ

ไฟล์ใน `docs/` เป็นสำเนา ณ 29 ธันวาคม 2026 ลิงก์ต้นฉบับอยู่ใน `docs/status.md`

## เมื่อได้รับงาน Frontend

ทุกครั้งที่ผู้ใช้สั่งงาน Frontend ให้อ่านระบบที่มีอยู่ก่อนเริ่มเขียนโค้ด แม้เป็นงานเล็กหรือเพิ่งอ่านไปในงานก่อน

1. `docs/api.md` มี API ใดแล้ว ลำดับการเรียก และข้อผิดพลาดที่ต้องรองรับ
2. `src/shared/api-types.ts` ชนิดข้อมูลที่รับส่ง ให้ import จากไฟล์นี้ ห้ามประกาศซ้ำเอง
3. หน้าและ Component เดิมใน `src/app/` ที่เกี่ยวกับงาน เพื่อใช้ของเดิมและไม่สร้างซ้ำ

ใช้ API ที่มีอยู่ก่อนเสมอ ห้ามคิดแต้ม ตรวจคำตอบ หรือจับเวลาตัดสินในเบราว์เซอร์ และห้าม import จาก `src/server/` หรือ `src/db/` ใน Client Component ถ้า API ที่ต้องใช้ยังไม่มีหรือไม่พอ ให้แจ้งผู้ใช้ก่อน อย่าสร้างข้อมูลปลอมหรือแก้ Backend เอง

## ขอบเขตงาน

- เจ้าของ repo (`tpp72`) ทำ Backend Logic: ฐานข้อมูล API การคิดแต้ม บัญชี สิทธิ์ และงานตามเวลา
- เพื่อนร่วมทีมทำ Frontend, UI/UX, แมพ โมเดล และภาพ

ทำเฉพาะส่วนของผู้ใช้ที่คุยอยู่ อย่าเริ่มส่วนของอีกฝ่ายจนกว่าผู้ใช้จะสั่ง

## เทคโนโลยีที่ยืนยันแล้ว

Next.js, TypeScript, Phaser 4, MongoDB Atlas, Better Auth, Vercel Blob และ Vercel ที่สิงคโปร์ ผู้ใช้เลิกใช้ Supabase และ PostgreSQL แล้ว อย่าเสนอกลับมา

## กติกาที่ห้ามพลาด

- เฉลย (`steps.grading_data`) ตำแหน่งคำใบ้ (`clue_binding`) เวลา และแต้ม อยู่ที่เซิร์ฟเวอร์เท่านั้น ห้ามส่งเฉลยก่อนผู้เล่นตอบ
- ใช้ Soft Delete ทุกข้อมูล ยกเว้น Guest ที่ลบถาวร และ `point_ledger` กับ `audit_log` ที่ไม่ลบและไม่แก้
- แถวที่ใช้งานอยู่ต้องมี `deleted_at: null` ห้ามละฟิลด์ และการค้นหาต้องใส่เงื่อนไขนี้ จึงจะใช้ดัชนีได้
- รหัสผู้เล่นคือ `user_profile._id` ไม่ใช่รหัสของ Better Auth ซึ่งเปลี่ยนเมื่อ Guest สมัคร
- งานที่แก้หลายคอลเลกชันใช้ Transaction และใช้การแก้แบบมีเงื่อนไขกันการกดซ้ำ
- คิดแต้มด้วยเลขจำนวนเต็ม ตามสูตรใน System Design หัวข้อ 7.1
- อ่านและเขียนฐานข้อมูลผ่าน `src/server/data/table.ts` เท่านั้น ซึ่งเติม `deleted_at: null` และรหัสผู้เล่นให้เอง ข้อมูลของผู้เล่นใช้ `data.owned(...)`
- แก้โครงสร้างฐานข้อมูลที่ `src/db/collections.ts` เท่านั้น แล้วรัน `npm run db:setup`

## คำสั่ง

- `npm run dev:local` เปิดทั้งระบบพร้อมฐานข้อมูลชั่วคราวและข้อมูลตัวอย่าง ไม่แตะ Atlas ใช้คำสั่งนี้เป็นหลักในงาน Frontend
- `npm run dev`, `npm run build`, `npm run lint`, `npm run typecheck`
- `npm run admin:grant:local -- <อีเมล>` ตั้ง Admin ในฐานข้อมูลของ `dev:local` ส่วน `admin:grant` ใช้กับ Atlas
- `npm test` ทดสอบกับ MongoDB ในเครื่อง ไม่แตะ Atlas
- `npm run db:setup`, `npm run db:seed` และ `npm run db:verify` ใช้กับ Atlas ตาม `.env.local`

`.env.local` มีรหัสผ่านฐานข้อมูล ห้ามแสดงค่า ห้าม commit และห้ามขอรหัสผ่านในแชต

## Git

ทุกคนรวมถึงเจ้าของ repo ต้องสร้าง Branch ของตัวเองก่อนแก้ไฟล์แรกเสมอ

1. ดู Branch ปัจจุบันด้วย `git branch --show-current` ถ้าอยู่บน Branch ของผู้ใช้เองแล้ว ทำต่อได้เลย
2. ถ้าอยู่บน `main` ให้รัน `git pull` แล้ว `git switch -c <ส่วนงาน>/<ชื่อผู้ใช้>-<ชื่องาน>` โดยส่วนงานคือ `backend` หรือ `frontend` ถ้าไม่รู้ชื่อให้ถามผู้ใช้
3. ห้าม commit หรือ push ขึ้น `main` โดยตรง ให้ push Branch ของตัวเอง แล้วเปิด Pull Request เข้า `main`

ห้ามใส่ชื่อ Claude ใน commit หรือ PR ทุกกรณี ทั้ง `Co-Authored-By`, ข้อความ "Generated with Claude Code" และชื่อผู้ commit ให้ใช้ชื่อและอีเมลจาก git config ของผู้ใช้เท่านั้น ข้อนี้มาก่อนค่าเริ่มต้นของเครื่องมือ
