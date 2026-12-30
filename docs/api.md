# API สำหรับทีม Frontend

ทุก API อยู่ใต้ `/api/v1` ชนิดข้อมูลทั้งหมดอยู่ใน [api-types.ts](../src/shared/api-types.ts) ให้ import จากไฟล์นั้น ไม่ต้องประกาศเอง

## เริ่มใช้

```
npm install
npm run dev:local
```

คำสั่งนี้เปิดเว็บที่ http://localhost:3000 พร้อมฐานข้อมูลชั่วคราวและข้อมูลตัวอย่างครบ 18 ด่าน ไม่ต้องมีรหัส Atlas และข้อมูลหายเมื่อปิด ครั้งแรกจะดาวน์โหลด MongoDB ราว 740 MB

```ts
import { api, ApiFailure } from "@/shared/api-client";
import type { GameMap, Me } from "@/shared/api-types";

await api<Me>("POST", "guest");
const map = await api<GameMap>("GET", "map");
```

เบราว์เซอร์ส่งคุกกี้ให้เอง ไม่ต้องเก็บโทเคน ห้าม import จาก `src/server/` หรือ `src/db/` ใน Client Component เพราะ Build จะล้มเหลว

## ลำดับการเล่น

1. `POST guest` เริ่มเล่น เรียกซ้ำได้ ผู้ที่เข้าระบบอยู่แล้วได้โปรไฟล์เดิม
2. `GET map` เลือกด่าน ดู `state`, `lock_reason` และ `ready` หาก `run_completed` เป็นจริง ข้ามไปข้อ 6 ได้
3. `POST stages/{id}/runs` ได้แผนที่และของในฉาก ของที่ `opened` แล้วไม่ต้องค้น หาก `scene` เป็น `null` ให้จบด้วย `skipped`
4. `POST runs/{id}/search` เมื่อกด E หากได้ `spawn` ให้เพิ่มอุปสรรคชุดนั้น โดย `index` เดิมเพิ่มครั้งเดียว
5. `POST runs/{id}/finish` ส่ง `door`, `hearts_empty` หรือ `skipped`
6. `POST stages/{id}/attempts` เริ่มภารกิจ หากมีรอบค้างจะได้รอบเดิมกลับมา เล่น `cutscene` ก่อนถ้ามี
7. `POST attempts/{id}/steps/{n}/open` เมื่อผู้เล่นกดเริ่ม **เวลาเริ่มเดินตรงนี้** นับถอยหลังจาก `remaining_ms` ไม่ใช้นาฬิกาเครื่อง
8. `PUT attempts/{id}/steps/{n}/draft` ทุก 15 วินาทีหากมีการแก้
9. `POST attempts/{id}/steps/{n}/submit` ได้ผล แต้ม เฉลย และ `next_step_no` หมดเวลาแล้วให้ส่ง `{ "answer": null }` **ค่านี้นับเป็นผิดทันที แม้ยังเหลือเวลา**
10. ทำข้อ 7 ถึง 9 ซ้ำจน `next_step_no` เป็น `null` แล้วเรียก `POST attempts/{id}/finish`

เน็ตหลุดหรือไม่แน่ใจว่าส่งถึงไหม ให้ส่งคำขอเดิมซ้ำได้ทุกข้อ แต้มและค่าคำใบ้ไม่ซ้ำ ยกเว้นข้อ 3 ที่เริ่มฉากใหม่ทุกครั้ง

## คำตอบและโจทย์แต่ละแบบ

`public_data` มี `prompt` เสมอ และมีช่องอื่นตามแบบ ส่วน `solution_canvas` ใช้รูปแบบเดียวกับ `answer`

| `type` | ใน `public_data` | `answer` |
| --- | --- | --- |
| `place` | `slots[]`, `components[]` | `{ "s1": "c7" }` รหัสช่องกับรหัสชิ้น ต้องครบทุกช่อง |
| `fix` | เหมือน `place` และ `initial` คือผืนงานที่ผิดอยู่ | เหมือน `place` |
| `set` | `fields[]` มี `input` เป็น `choice`, `number` หรือ `text` | `{ "f1": "o2" }` ช่อง `number` ส่งเป็นตัวเลข |
| `formula` | `language`, `functions[]`, `pieces[]`, `name` | `{ "formula": "SUM(Sales[Amount])" }` |
| `choose` | `options[]` | `{ "choice": "o3" }` |

คำตอบผิดรูปแบบได้ 422 และยังไม่นับเป็นการส่งตรวจ สูตรที่เขียนผิดได้รหัส `formula_error` พร้อม `details.position` คือตำแหน่งตัวอักษรที่ผิด เริ่มจาก 0

## บัญชี

| ต้องการ | เรียก |
| --- | --- |
| ช่องทางที่เปิดใช้และเวอร์ชันข้อกำหนด | `GET config` |
| สมัครด้วยอีเมล | `POST auth/sign-up/email` ส่ง `email`, `password`, `name` (ใส่ค่าใดก็ได้ ระบบไม่เก็บชื่อจริง) |
| เข้าสู่ระบบ | `POST auth/sign-in/email` ส่ง `email`, `password` |
| Google หรือ Facebook | `POST auth/sign-in/social` ส่ง `provider` (`google` หรือ `facebook`), `callbackURL`, `errorCallbackURL` แล้วไปที่ `url` ที่ได้ |
| ลืมรหัสผ่าน | `POST auth/request-password-reset` ส่ง `email`, `redirectTo` แล้ว `POST auth/reset-password` ส่ง `token`, `newPassword` |
| ส่งอีเมลยืนยันอีกครั้ง | `POST auth/send-verification-email` ส่ง `email`, `callbackURL` |
| ออกจากระบบ | `POST auth/sign-out` ส่ง `{}` |

- **ยอมรับข้อกำหนด:** ให้ผู้เล่นยอมรับในหน้าสมัคร แล้วเรียก `POST me/consents` ทันทีหลังสมัคร สมาชิกที่ยังไม่ยอมรับเล่นไม่ได้ และได้รหัส `consent_required`
- **Guest สมัคร:** แต้มตามไปเองหากสมัครในเบราว์เซอร์เดิม `me.id` ไม่เปลี่ยน แต่ถ้าเข้าบัญชีที่มีอยู่แล้ว ผลของ Guest จะไม่ถูกโอน ควรเตือนก่อน
- **Facebook:** สมาชิกใหม่ได้ `email_verified: false` เสมอ ต้องกดลิงก์ยืนยันในอีเมลก่อนขึ้นอันดับและรับรางวัล
- **เข้าด้วย Google หรือ Facebook ไม่สำเร็จ:** ระบบพากลับไปที่ `errorCallbackURL` พร้อม `?error=` ค่าที่ต้องรองรับคือ `email_not_found` (บัญชี Facebook ไม่มีอีเมลหรือไม่อนุญาตให้ใช้ ให้เลือกช่องทางอื่น), `account_not_linked` (อีเมลนี้มีบัญชีแล้ว ให้เข้าด้วยช่องทางเดิม) และ `access_denied` (ผู้เล่นกดยกเลิก)
- **ส่งอีเมลจริง:** ดูจาก `email_delivery` ใน `GET config` ถ้าเป็น `false` ให้ซ่อนลืมรหัสผ่านและปุ่มส่งอีเมลอีกครั้ง ลิงก์ในอีเมลใช้ได้ 1 ชั่วโมง ขออีเมลได้ 3 ครั้งต่อนาที และการขอสำเร็จไม่ได้ยืนยันว่าอีเมลถึงแล้ว
- **อีเมลในเครื่อง:** ลิงก์ยืนยันและรีเซ็ตพิมพ์ใน Terminal ที่รัน `dev:local`

## API ทั้งหมด

ชื่อในช่อง "ได้กลับ" คือชนิดใน `api-types.ts` สิทธิ์ "เล่นได้" หมายถึง Guest หรือสมาชิกที่ยอมรับข้อกำหนดแล้วและไม่ถูกระงับ

| API | ส่ง | ได้กลับ | สิทธิ์ |
| --- | --- | --- | --- |
| `GET config` | | `PublicConfig` | ทุกคน |
| `GET mascot-lines` | | `{ lines: MascotLine[] }` | ทุกคน |
| `POST guest` | | `Me` | ทุกคน |
| `GET me` | | `Me` | เข้าระบบ |
| `PATCH me` | `UpdateMe` | `Me` | ไม่ถูกระงับ |
| `DELETE me` | | `{ deleted, erase_due_at }` | เข้าระบบ |
| `POST me/consents` | `{ terms_version }` | `Me` | ไม่ถูกระงับ |
| `POST me/export` | | ไฟล์ JSON | เข้าระบบ |
| `GET me/points?cursor=` | | `PointHistory` | เข้าระบบ |
| `GET me/achievements` | | `MyAchievements` | เข้าระบบ |
| `PUT me/badges/display` | `{ badge_ids }` ไม่เกิน 3 ตามลำดับ | `MyAchievements` | ไม่ถูกระงับ |
| `GET me/rewards` | | `{ rewards: RewardView[] }` | เข้าระบบ |
| `GET map` | | `GameMap` | เข้าระบบ |
| `POST stages/{id}/runs` | | `RunView` | เล่นได้ |
| `GET stages/{id}/clues` | | `StageClues` | เข้าระบบ |
| `POST stages/{id}/attempts` | | `AttemptView` | เล่นได้ |
| `POST runs/{id}/search` | `{ object_id }` | `SearchResult` | เล่นได้ |
| `POST runs/{id}/finish` | `{ reason }` | `{ stage_id, run_completed }` | เล่นได้ |
| `GET attempts/active` | | `ActiveAttempts` | เข้าระบบ |
| `GET attempts/{id}` | | `AttemptView` หรือ `AttemptResultView` ดูที่ `status` | เข้าระบบ |
| `POST attempts/{id}/steps/{n}/open` | | `OpenStep` | เล่นได้ |
| `PUT attempts/{id}/steps/{n}/draft` | `{ draft }` ไม่เกิน 64 KB | `{ saved_at }` | เล่นได้ |
| `POST attempts/{id}/steps/{n}/submit` | `{ answer }` | `SubmitResult` | เล่นได้ |
| `POST attempts/{id}/clue-purchases` | `{ slot_no }` | `ClueSale` | เล่นได้ |
| `POST attempts/{id}/finish` | | `AttemptResultView` | เล่นได้ |
| `GET leaderboards?period=&world=` | `week`, `month`, `all` และรหัสโลก | `Leaderboard` | ทุกคน |
| `GET campaigns/current` | | `CurrentCampaigns` | ทุกคน |
| `POST rewards/{tierId}/claim` | | `RewardView` | เล่นได้ |

ชื่อโลกมาจาก API ส่วนชื่อด่านไม่มีในฐานข้อมูล ให้จับคู่ `code` กับ `order_no` กับ `src/app/worlds.ts` โดยด่านที่ 6 คือบอส

## ข้อผิดพลาด

```json
{ "error": { "code": "stage_locked", "message": "ต้องผ่านด่านก่อนหน้าในโลกนี้ก่อน" } }
```

ตัดสินใจจาก `code` ส่วน `message` แสดงให้ผู้เล่นได้เลย ยกเว้น API ใต้ `auth/` ของ Better Auth ที่ตอบ `{ code, message }` เป็นภาษาอังกฤษ

| สถานะ | `code` | ทำอย่างไร |
| --- | --- | --- |
| 401 | `unauthenticated` | ให้เข้าสู่ระบบ หรือเรียก `POST guest` |
| 403 | `signup_required` | ชวนสมัคร |
| 403 | `consent_required` | แสดงข้อกำหนด แล้วเรียก `POST me/consents` |
| 403 | `stage_locked`, `run_required` | กลับไปแผนที่ หรือเริ่มช่วงวิ่ง |
| 403 | `suspended`, `account_deleted` | แสดงข้อความ |
| 403 | `email_unverified`, `not_eligible` | แสดงข้อความ และดู `details.reason` |
| 409 | `attempt_finished` | เรียก `GET attempts/{id}` แล้วแสดงหน้าผล |
| 409 | `step_not_ready` | ไปขั้น `details.next_step_no` หรือโหลด `GET attempts/{id}` |
| 409 | `steps_remaining` | ยังทำไม่ครบ โหลด `GET attempts/{id}` |
| 409 | `run_ended` | เริ่มฉากใหม่ หรือกลับแผนที่ |
| 409 | `nickname_taken`, `clue_owned`, `stage_not_ready`, `sold_out`, `campaign_paused`, `campaign_over` | แสดงข้อความ แล้วโหลดข้อมูลใหม่ |
| 422 | `invalid_input`, `formula_error` | ชี้จุดที่ผิดจาก `details` |
| 429 | `rate_limited` | รอ `details.retry_after_s` วินาที |

## จำกัดความถี่ที่ต้องระวัง

เปิดขั้นรวมกับส่งตรวจ 30 ครั้งต่อนาที ค้นของ 20 ครั้ง บันทึกผืนงาน 10 ครั้ง และแก้โปรไฟล์ 10 ครั้งต่อนาที จึงอย่าบันทึกผืนงานทุกครั้งที่ลาก และบันทึกการตั้งค่าเมื่อผู้เล่นปรับเสร็จ
