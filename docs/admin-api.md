# API หลังบ้าน

ทุก API อยู่ใต้ `/api/v1/admin` ชนิดข้อมูลอยู่ใน [admin-types.ts](../src/shared/admin-types.ts) วิธีเรียกและรูปแบบข้อผิดพลาดเหมือน [api.md](api.md)

⚠️ คำตอบของหลังบ้านมีเฉลย ตำแหน่งคำใบ้ และอีเมล ห้ามนำไปใช้ในหน้าเกม

## เข้าหลังบ้านครั้งแรก

1. สมัครในเกมและยืนยันอีเมล ในเครื่องให้กดลิงก์ที่พิมพ์ใน Terminal ของ `dev:local`
2. ตั้ง Admin คนแรกด้วย `npm run admin:grant:local -- you@example.com` ส่วนบน Atlas ใช้ `npm run admin:grant -- you@example.com` คนต่อไปตั้งที่ `PATCH roles/{id}` แล้วเข้าหลังบ้านได้เลย

### ยืนยันตัวตน 2 ขั้น (เลือกเปิดเอง)

ไม่บังคับ แต่ผู้ที่เปิดแล้วต้องใส่รหัสทุกครั้งที่เข้าใหม่ แนะนำให้ Admin เปิด เพราะหลังบ้านแก้แต้ม รางวัล และสิทธิ์ได้

1. `POST auth/two-factor/enable` ส่ง `{ "password": "…" }` ได้ `totpURI` สำหรับทำ QR และ `backupCodes` ผู้ที่เข้าด้วย Google หรือ Facebook ไม่ต้องส่งรหัสผ่าน
2. ให้สแกน QR เดียวกันด้วยเครื่องสำรองอีก 1 เครื่อง และเก็บรหัสสำรองไว้
3. `POST auth/two-factor/verify-totp` ส่ง `{ "code": "123456" }` จึงถือว่าเปิด

ปิดได้ด้วย `POST auth/two-factor/disable` ส่ง `{ "password": "…" }` ในเซสชันที่ใส่รหัสแล้ว

เมื่อเปิดแล้ว ครั้งต่อไป

- **เข้าด้วยอีเมล:** `auth/sign-in/email` ตอบ `twoFactorRedirect: true` ให้ถามรหัส แล้วเรียก `auth/two-factor/verify-totp`
- **เข้าด้วย Google หรือ Facebook:** API หลังบ้านตอบ `two_factor_required` ให้ถามรหัส แล้วเรียก `POST admin/verify` ส่ง `{ "code": "123456" }` หรือ `{ "backup_code": "…" }`

## กติกาที่ใช้ทุกหน้า

- รายการแบ่งหน้าละ 50 แถว ใหม่สุดก่อน ส่ง `?cursor=` ด้วยค่า `next_cursor` เพื่ออ่านหน้าถัดไป
- API ที่เขียนว่า "เหตุผล" ต้องส่ง `{ "reason": "…" }` ยาวอย่างน้อย 3 ตัวอักษร
- เวลาส่งเป็น ISO 8601 พร้อมเขตเวลา เช่น `2027-01-01T00:00:00+07:00`
- ทุกการแก้ไขบันทึกใน Audit log เอง
- แสดงข้อความจากทีมงานและ Excel เป็นข้อความธรรมดา ห้ามใส่เป็น HTML

## Editor และ Admin

### ภารกิจ

| API | ส่ง | ได้กลับ |
| --- | --- | --- |
| `GET missions?stage_id=&status=` | | `Page<AdminMissionRow>` |
| `POST missions` | `CreateMission` | `AdminMission` |
| `GET missions/{id}` | | `AdminMission` |
| `PATCH missions/{id}` | `EditMission` | `AdminMission` |
| `POST missions/{id}/playtest` | `Playtest` | `PlaytestResult` ไม่บันทึกผล |
| `POST missions/{id}/submit` และ `/withdraw` | | `AdminMission` |
| `POST missions/{id}/retire`, `DELETE missions/{id}` | เหตุผล | `AdminMission`, `{ ok }` |
| `GET reviews` | | `Page<ReviewRow>` |
| `POST reviews/{versionId}/approve` | | `AdminMission` |
| `POST reviews/{versionId}/reject` | `{ comment }` | `AdminMission` กลับเป็นร่าง |

- ร่างบันทึกได้แม้ยังไม่ครบ `problems` บอกสิ่งที่ต้องแก้ก่อนส่งตรวจ
- แก้ภารกิจที่เผยแพร่แล้วจะได้เวอร์ชันใหม่เป็นร่าง ผู้เล่นยังได้เวอร์ชันเดิมจนกว่าจะอนุมัติ
- ผู้ที่เคยเขียนหรือแก้เวอร์ชันนั้นอนุมัติเองไม่ได้ ดูที่ `can_review`
- ด่านต้องเหลือภารกิจอย่างน้อย 2 ชุด จึงเลิกใช้ชุดรองสุดท้ายไม่ได้

### เนื้อหาอื่น

`{ชนิด}` คือ `worlds`, `stages`, `clues`, `scenes`, `cutscenes`, `mascot-lines` และเฉพาะ Admin คือ `badges`, `achievements`

| API | ส่ง | หมายเหตุ |
| --- | --- | --- |
| `GET {ชนิด}` | | กรองด้วย `status` ส่วน `stages` ใช้ `world_id` และ `clues`, `scenes`, `cutscenes` ใช้ `stage_id` |
| `POST {ชนิด}` | ฟิลด์ตามชนิดใน `AdminContent` | เริ่มเป็นร่าง |
| `GET`, `PATCH {ชนิด}/{id}` | เฉพาะช่องที่แก้ | |
| `POST {ชนิด}/{id}/publish` | | ฉากและ Cutscene ชุดเดิมเลิกใช้ให้เอง |
| `POST {ชนิด}/{id}/retire`, `DELETE {ชนิด}/{id}` | เหตุผล | ต้องเลิกใช้ก่อนลบ |

- `worlds`, `stages` และ `clues` ไม่มีสถานะ แก้แล้วมีผลทันที
- ฉากแก้ได้เฉพาะร่าง หากเผยแพร่แล้วให้สร้างใหม่ และต้องมีคำใบ้ 3 ใบ ของหลอก 2 ถึง 3 ชิ้น กับอุปสรรค 3 ชุดจึงเผยแพร่ได้
- ระบบยังไม่ตรวจว่าเดินถึงของทุกชิ้นได้ เพราะยังไม่ได้ตกลงรูปแบบไฟล์แมพ ให้คนลองเดินก่อนเผยแพร่
- Achievement ใหม่นับจากประวัติเดิมด้วยงาน `count-achievements`

### นำเข้า Excel

1. `POST imports` แบบ `multipart/form-data` ช่อง `file` ได้ `ImportDetail` ที่มี `errors` บอกแถวและคอลัมน์
2. ถ้ามีที่ผิด ให้แก้ไฟล์แล้วอัปโหลดใหม่ ถ้าไม่มี ให้เรียก `POST imports/{id}/confirm` หรือ `/cancel`
3. `GET imports/steps?stage_id=` ให้ขั้นที่ยืนยันแล้ว เพื่อนำไปใส่ใน `steps` ของภารกิจ

`GET imports` และ `GET imports/{id}` ใช้ดูย้อนหลัง

ไฟล์ .xlsx ไม่เกิน 4 MB และ 500 แถว อ่านเฉพาะแผ่นแรก แถวแรกเป็นชื่อคอลัมน์ตาม Requirement หัวข้อ 8.3 ตัวเลือกคั่นด้วย `;` ส่วนสูตรหลายแบบให้ขึ้นบรรทัดใหม่ในช่องเดิม (Alt+Enter) เพราะ `;` เป็นส่วนหนึ่งของ Power Fx

### รายงาน

กรองได้ด้วย `from`, `to`, `world_id`, `stage_id` ค่าเริ่มต้นคือ 30 วันล่าสุด

| API | ได้กลับ |
| --- | --- |
| `GET reports/overview` | `OverviewReport` |
| `GET reports/stages` | `StageReport` |
| `GET reports/questions` | `QuestionReport` |
| `GET reports/anomalies` (Admin) | `AnomalyReport` กรองได้เฉพาะวันที่ |

ผลของ Guest ที่ไม่สมัครถูกลบใน 24 ชั่วโมง ตัวเลขย้อนหลังจึงน้อยกว่าที่เล่นจริง

## เฉพาะ Admin

| API | ส่ง | ได้กลับ |
| --- | --- | --- |
| `GET players?q=&status=&role=` | | `Page<AdminPlayerRow>` ค้นด้วยต้นชื่อเล่น หรืออีเมลเต็ม |
| `GET players/{id}` | | `AdminPlayer` |
| `PATCH players/{id}` | `{ status, reason }` | `AdminPlayerRow` |
| `POST point-adjustments` | `AdjustPoints` | `AdjustedPoints` |
| `GET roles` | | `{ items: AdminPlayerRow[] }` ทีมงานทั้งหมด |
| `PATCH roles/{id}` | `{ role, reason }` | `AdminPlayerRow` |
| `GET rules`, `POST rules` | `AddRules` | `RulesList`, กติกาเวอร์ชันใหม่ |
| `GET audit-logs?actor_id=&target_id=&action=&from=&to=` | | `Page<AuditEntry>` |
| `GET deleted?type=&deleted_by=&from=&to=` | | `Page` ของแถวที่ลบ ต้องเลือก `type` ตาม `DeletedType` |
| `POST deleted/{type}/{id}/restore` | `Restore` | `{ ok, id }` |

- **ปรับแต้ม:** สร้าง `request_id` ครั้งเดียวต่อฟอร์ม กดซ้ำจึงปรับครั้งเดียว หากแก้รายการเดิม ใส่ `entry_id` เพื่อให้นับในสัปดาห์และเดือนของรายการนั้น แต้มรวมติดลบไม่ได้
- **กติกา:** ส่งครบทุกหมวดทุกครั้ง มีผลกับรอบที่เริ่มหลัง `active_from`
- **สิทธิ์:** เปลี่ยนหรือระงับตนเองไม่ได้ และต้องถอดสิทธิ์ก่อนระงับทีมงาน
- **กู้คืน:** `parent_deleted` ให้กู้รายการแม่ก่อน `duplicate` ให้ใส่ค่าใหม่ใน `values` ตาม `details.fields` เนื้อหากลับมาเป็นร่างเสมอ

### กิจกรรมและรางวัล

| API | ส่ง | ได้กลับ |
| --- | --- | --- |
| `GET campaigns?status=` | | `Page<AdminCampaignRow>` |
| `POST campaigns` | `CreateCampaign` | `AdminCampaign` |
| `GET`, `PATCH`, `DELETE campaigns/{id}` | ช่องที่แก้ หรือเหตุผลเมื่อลบ | `AdminCampaign` |
| `POST campaigns/{id}/publish`, `/unpublish`, `/pause`, `/resume`, `/close` | | `AdminCampaign` |
| `POST campaigns/{id}/tiers` | `CreateTier` | `AdminTier` |
| `PATCH`, `DELETE reward-tiers/{id}` | ช่องที่แก้ หรือเหตุผลเมื่อลบ | `AdminTier` |
| `POST reward-tiers/{id}/codes` | `{ codes: string[] }` ครั้งละไม่เกิน 1,000 | `AdminTier` |
| `GET reward-claims?status=&campaign_id=` | | `Page<AdminClaimRow>` |
| `GET reward-claims/{id}` | | `AdminClaim` พร้อมประวัติแต้มและสัญญาณผิดปกติ |
| `POST reward-claims/{id}/approve`, `/deliver` | | `AdminClaim` |
| `POST reward-claims/{id}/reject` | เหตุผล ผู้เล่นเห็นข้อความนี้ | `AdminClaim` |
| `GET reward-claims/export?status=&campaign_id=` | | ไฟล์ CSV มีอีเมล ไม่มีโค้ด |

- เผยแพร่ได้เมื่อมีรางวัล ช่วงเวลาไม่ซ้อนกับกิจกรรมอื่น และโค้ดครบตามจำนวนสิทธิ์ หากเลยเวลาเริ่มแล้ว ระบบใช้เวลาที่กดเผยแพร่แทน
- หลังเผยแพร่ แก้ได้เฉพาะชื่อ ขยายเวลา และเพิ่มจำนวนสิทธิ์ ถ้ายังไม่เริ่ม ใช้ `unpublish` เพื่อกลับไปแก้
- โค้ดซ้ำได้ `duplicate` พร้อม `details.lines` คือลำดับในรายการที่ส่งมา ระบบไม่ส่งโค้ดกลับมาให้หลังบ้านเห็นอีก
- อนุมัติแล้วผู้เล่นเห็นโค้ดทันที จึงปฏิเสธได้เฉพาะคำขอที่ยังรอตรวจ

## ข้อผิดพลาดเฉพาะหลังบ้าน

| รหัส | สถานะ | ความหมาย |
| --- | --- | --- |
| `two_factor_required` | 403 | เปิดยืนยัน 2 ขั้นไว้ แต่ยังไม่ได้ใส่รหัสในเซสชันนี้ |
| `own_work` | 403, 409 | ตรวจงานตนเอง หรือเปลี่ยนสิทธิ์ตนเอง |
| `wrong_code` | 422 | รหัส 6 หลักหรือรหัสสำรองผิด |
| `content_invalid` | 422 | เนื้อหายังไม่พร้อม ดู `details.problems` หรือ `details.errors` |
| `wrong_status` | 409 | สถานะปัจจุบันทำคำสั่งนี้ไม่ได้ |
| `stale` | 409 | มีคนแก้ไปแล้ว ให้โหลดใหม่ |
| `duplicate` | 409 | ค่าซ้ำ ดู `details.fields` หรือ `details.lines` |
| `in_use` | 409 | มีข้อมูลอื่นหรือผลการเล่นใช้อยู่ |
| `stage_minimum` | 409 | ด่านจะเหลือภารกิจน้อยกว่า 2 ชุด |
| `schedule_overlap` | 409 | ช่วงเวลากิจกรรมซ้อนกัน |
| `parent_deleted` | 409 | ต้องกู้คืนรายการแม่ก่อน ดู `details.field` และ `details.id` |
