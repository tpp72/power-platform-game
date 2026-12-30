# สถานะงาน

อัปเดต 30 ธันวาคม 2026

ต้นฉบับเอกสาร: [Requirement](https://claude.ai/artifact/FqoxBJdT638TKvVpUvdrWN) และ [System Design](https://claude.ai/artifact/MeQ6qrbH7Xd2Bo8WMRNpp6)

## ลำดับงานของโครงการ

Requirement → System Design → UI/UX → Development → Integration → Testing & UAT → Deployment → Documentation

## ทำแล้ว

- Requirement และ System Design
- Cluster `game-dev` บน Atlas รุ่น Free ที่สิงคโปร์ ใช้พัฒนาเท่านั้น ข้อจำกัดอยู่ใน System Design หัวข้อ 9.1
- ฐานข้อมูล `game_dev` มี 29 คอลเลกชัน ส่วนโค้ดล่าสุดมี 30 เพราะเพิ่ม `rate_limit` พร้อมกฎตรวจข้อมูลและดัชนี ผ่านการทดสอบทั้งในเครื่องและบน Atlas
- โปรเจกต์ Next.js และหน้าแรก "นายน์นักสืบอวกาศ" ตามแบบใน Figma ยืดหดตามทุกขนาดจอ ปุ่มเริ่มเล่นและเข้าสู่ระบบยังแสดงแค่ข้อความว่ายังไม่เปิด เพราะยังไม่มีหน้าแผนที่กับหน้าเข้าสู่ระบบ
- ตั้ง Git และเชื่อม GitHub แล้วที่ [tpp72/power-platform-game](https://github.com/tpp72/power-platform-game)
- เว็บต่อฐานข้อมูลผ่าน `src/db/app.ts` และตรวจได้ที่ `GET /api/v1/health` ส่วน `vercel.json` ตั้งภูมิภาคสิงคโปร์ เว็บอยู่ที่ [9game.tpp72.com](https://9game.tpp72.com) (ที่อยู่เดิม `power-platform-game.vercel.app` ยังเปิดได้) และต่อ Atlas ได้แล้ว
- เว็บบน Vercel ใช้ผู้ใช้ฐานข้อมูลที่มี Custom Role `webApp`: อ่านและเพิ่มได้ทุกคอลเลกชัน แก้ได้ 27 คอลเลกชัน ยกเว้น `point_ledger` กับ `audit_log` และลบถาวรไม่ได้ ถ้าเพิ่มคอลเลกชันใหม่ ต้องเพิ่มชื่อในสิทธิ์ `update` ของ Role นี้ด้วย

- API ของผู้เล่นครบตาม System Design หัวข้อ 6.1: Guest และบัญชี แผนที่ ช่วงวิ่ง ภารกิจ แต้ม Level อันดับ Achievement กิจกรรม และรางวัล วิธีเรียกอยู่ใน [api.md](api.md)
- API หลังบ้านครบตาม System Design หัวข้อ 6.2 พร้อมยืนยันตัวตน 2 ขั้นแบบเลือกเปิดเอง นำเข้า Excel รายงาน กิจกรรม และการกู้คืน วิธีเรียกอยู่ใน [admin-api.md](admin-api.md) ยังไม่มีหน้าเว็บ
- งานตามเวลา 5 งานที่ `GET /api/v1/jobs/{ชื่อ}`: `expire-attempts` ทุก 5 นาที `delete-guests` กับ `count-achievements` ทุกชั่วโมง `erase-accounts` ทุกวัน และ `check-points` ทุกคืน
- `npm run dev:local` เปิดทั้งระบบในเครื่องพร้อมข้อมูลตัวอย่าง 18 ด่าน 36 ภารกิจ (ไม่ใช่โจทย์จริง)

## ต้องทำก่อนใช้ API บน Vercel

1. รัน `npm run db:setup` กับ Atlas เพื่อเพิ่ม `rate_limit` ฟิลด์ใหม่ของ `attempt` ดัชนีของรายงาน และดัชนีของ Better Auth แล้วรัน `npm run db:seed` หากต้องการข้อมูลตัวอย่าง
2. เพิ่มสิทธิ์ใน Role `webApp`: `update` ที่ `rate_limit` และ `update` กับ `remove` ที่ `user`, `session`, `account`, `verification`, `twoFactor`
3. สร้างผู้ใช้ฐานข้อมูลที่ลบได้ แล้วใส่เป็น `MONGODB_PURGE_URI` หากไม่มี Guest จะลบข้อมูลไม่ได้
4. ใส่ `BETTER_AUTH_SECRET`, `CRON_SECRET` และ `REWARD_CODE_KEY` ใน Vercel ตาม `.env.example`
5. งานตามเวลา: `vercel.json` เรียกครบ 5 งานวันละครั้ง (แผน Hobby ตั้งถี่กว่านี้ไม่ได้และจะ Deploy ไม่ผ่าน) ส่วนรอบทุก 5 นาทีและทุกชั่วโมงใช้ Cloudflare Worker ใน `scheduler/` ซึ่งต้อง Deploy แยก ใน `scheduler/` ให้รัน `npx wrangler deploy` แล้ว `npx wrangler secret put CRON_SECRET` ใส่ค่าเดียวกับใน Vercel
6. ส่งอีเมล: ใส่ `RESEND_API_KEY` และ `EMAIL_FROM` ใน Vercel โดยโดเมนใน `EMAIL_FROM` ต้องยืนยันใน Resend แล้ว แผนฟรีส่งได้วันละ 100 ฉบับ ตรวจว่าเปิดแล้วจาก `email_delivery` ใน `GET config`
7. ตั้ง Admin คนแรกด้วย `npm run admin:grant -- <อีเมล>` หลังบัญชีนั้นยืนยันอีเมลแล้ว

## ก่อนเปิดเข้าสู่ระบบด้วย Facebook

ปุ่มเปิดเมื่อใส่ `FACEBOOK_CLIENT_ID` (App ID) และ `FACEBOOK_CLIENT_SECRET` (App Secret) ครบ และ `GET config` ตอบ `sign_in.facebook: true`

1. สร้างแอปที่ Meta for Developers เพิ่ม Facebook Login และเปิดสิทธิ์ `email` กับ `public_profile`
2. ใส่ Valid OAuth Redirect URI เป็น `https://9game.tpp72.com/api/v1/auth/callback/facebook`
3. ใส่หน้านโยบายความเป็นส่วนตัวและวิธีขอลบข้อมูล แล้วเปลี่ยนแอปเป็น Live มิฉะนั้นเข้าได้เฉพาะผู้ที่มีบทบาทในแอป
4. ต้องมีบริการส่งอีเมลจริงก่อน เพราะสมาชิกจาก Facebook ต้องยืนยันอีเมลจึงขึ้นอันดับและรับรางวัลได้

Microsoft ถูกตัดออกเมื่อ 30 ธันวาคม 2026 แก้แล้วทั้งต้นฉบับ Requirement กับ System Design และสำเนาใน `docs/`

ยืนยันตัวตน 2 ขั้นของหลังบ้านเปลี่ยนจากบังคับเป็นเลือกเปิดเองเมื่อ 30 ธันวาคม 2026 แก้ในสำเนา `docs/` แล้ว แต่ต้นฉบับ Requirement (ADM-09) กับ System Design (8.2) ยังไม่ได้แก้

## ยังไม่ได้ทำ

1. หน้าเว็บหลังบ้าน
2. ขั้นแบบ `fix` ตรวจด้วยการเทียบผืนงานไปก่อน ต้องเปลี่ยนไปรัน `sim-core` เมื่อมีแล้ว
3. CAPTCHA ตอนเริ่มเป็น Guest
4. ตรวจว่าเดินถึงของทุกชิ้นในฉากได้ก่อนเผยแพร่ รอตกลงรูปแบบไฟล์แมพ
5. ขยายรายการคำต้องห้ามใน `src/server/account/nickname.ts` และใส่เวอร์ชันข้อกำหนดจริงใน `config.ts`
6. Load test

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

ค่าของหลังบ้านอยู่ใน `src/server/admin/`

- ไฟล์ Excel ไม่เกิน 4 MB แทน 5 MB ในเอกสาร เพราะ Vercel รับคำขอได้ไม่เกิน 4.5 MB
- ตอบเร็วผิดปกติ: ถูกภายใน 3 วินาทีตั้งแต่ 10 ขั้นขึ้นไป
- แต้มสูงผิดปกติ: ตั้งแต่ 5 เท่าของค่ากลาง และไม่ต่ำกว่า 5,000 แต้ม

## รอผู้ใช้หรือทีมตัดสินใจ

- งบต่อเดือน และจะซื้อ Static IPs ของ Vercel หรือไม่
- ฝ่ายกฎหมายรับการเก็บข้อมูลที่สิงคโปร์ได้หรือไม่ Atlas รุ่น M10 มีภูมิภาคไทยให้เลือก
- ใครทำหน้าเว็บหลังบ้าน และใครดูแล `sim-core`
- รหัสของวัตถุ จุดค้นหา และประตูในไฟล์แมพ ที่ต้องตรงกับฐานข้อมูล
- Vercel Blob สร้างที่สิงคโปร์ได้หรือไม่ ยังไม่ได้ตรวจ
