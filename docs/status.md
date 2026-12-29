# สถานะงาน

อัปเดต 29 ธันวาคม 2026

ต้นฉบับเอกสาร: [Requirement](https://claude.ai/artifact/FqoxBJdT638TKvVpUvdrWN) และ [System Design](https://claude.ai/artifact/MeQ6qrbH7Xd2Bo8WMRNpp6)

## ลำดับงานของโครงการ

Requirement → System Design → UI/UX → Development → Integration → Testing & UAT → Deployment → Documentation

## ทำแล้ว

- Requirement และ System Design
- Cluster `game-dev` บน Atlas รุ่น Free ที่สิงคโปร์ ใช้พัฒนาเท่านั้น ข้อจำกัดอยู่ใน System Design หัวข้อ 9.1
- ฐานข้อมูล `game_dev` มี 29 คอลเลกชัน พร้อมกฎตรวจข้อมูลและดัชนี ผ่านการทดสอบทั้งในเครื่องและบน Atlas
- โปรเจกต์ Next.js และหน้าแรกแบบแผนที่เมืองจากทีม Frontend
- ตั้ง Git และเชื่อม GitHub แล้วที่ [tpp72/power-platform-game](https://github.com/tpp72/power-platform-game)
- เว็บต่อฐานข้อมูลผ่าน `src/db/app.ts` และตรวจได้ที่ `GET /api/v1/health` ส่วน `vercel.json` ตั้งภูมิภาคสิงคโปร์ เว็บอยู่ที่ [power-platform-game.vercel.app](https://power-platform-game.vercel.app) และต่อ Atlas ได้แล้ว
- เว็บบน Vercel ใช้ผู้ใช้ฐานข้อมูลที่มี Custom Role `webApp`: อ่านและเพิ่มได้ทุกคอลเลกชัน แก้ได้ 27 คอลเลกชัน ยกเว้น `point_ledger` กับ `audit_log` และลบถาวรไม่ได้ ถ้าเพิ่มคอลเลกชันใหม่ ต้องเพิ่มชื่อในสิทธิ์ `update` ของ Role นี้ด้วย

## ยังไม่ได้ทำ เรียงตามลำดับที่แนะนำ

ผู้ใช้สั่งพักไว้ก่อน ให้ถามก่อนเริ่มข้อแรก

1. ชั้นเข้าถึงข้อมูล: อ่าน เขียน Soft Delete และกู้คืน ที่เติม `deleted_at: null` และบังคับรหัสผู้เล่นให้เอง
2. ผู้ใช้ฐานข้อมูลแยกสำหรับงานลบ Guest ถาวร เพราะ Role `webApp` ลบไม่ได้ ส่วน `.env.local` ยังใช้ผู้ใช้ที่มีสิทธิ์เต็ม
3. API Contract ให้ทีม Frontend ทำก่อนข้อ 1 ได้ หากทีมนั้นพร้อมเริ่ม
4. การคิดแต้ม โบนัส Level และอันดับ
5. Better Auth และการเปลี่ยนจาก Guest เป็น Player
6. Game API, Admin API และงานตามเวลา

## พิสูจน์แล้วบน Atlas

- ดัชนีไม่ซ้ำแบบ `deleted_at: null` กันค่าซ้ำได้จริงและถูกใช้ในการค้นหา
- Transaction ยกเลิกครบเมื่อล้มเหลว และการกดพร้อมกันไม่ทำให้ได้รอบ คำตอบ หรือรางวัลเกิน

## ค่าที่ตั้งไว้ก่อนเพราะเอกสารไม่ได้ระบุ

อยู่ใน `src/db/collections.ts` และแก้ได้

- `cutscene.moment`: intro, after_step_5, after_step_10, ending
- `cutscene.condition`: always, advantage, disadvantage, passed, failed
- `import_batch.status`: uploaded, confirmed, cancelled
- `reward_claim.status`: pending, approved, rejected, delivered, cancelled
- `reward_tier.quota` ต้องใส่อย่างน้อย 1 ยังไม่มีแบบไม่จำกัดจำนวน

## รอผู้ใช้หรือทีมตัดสินใจ

- งบต่อเดือน และจะซื้อ Static IPs ของ Vercel หรือไม่
- บริการส่งอีเมลยืนยันบัญชีและรีเซ็ตรหัสผ่าน
- ฝ่ายกฎหมายรับการเก็บข้อมูลที่สิงคโปร์ได้หรือไม่ Atlas รุ่น M10 มีภูมิภาคไทยให้เลือก
- ใครทำหน้าเว็บหลังบ้าน และใครดูแล `sim-core`
- รหัสของวัตถุ จุดค้นหา และประตูในไฟล์แมพ ที่ต้องตรงกับฐานข้อมูล
- Vercel Blob สร้างที่สิงคโปร์ได้หรือไม่ ยังไม่ได้ตรวจ
