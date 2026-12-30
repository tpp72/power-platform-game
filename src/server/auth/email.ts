import "server-only";
import { randomUUID } from "node:crypto";
import { emailEnv } from "./config.ts";

export type EmailKind = "verify" | "reset";
export interface Email { to: string; kind: EmailKind; link: string }

const TEXT: Record<EmailKind, { subject: string; intro: string; button: string; note: string }> = {
  verify: {
    subject: "ยืนยันอีเมลของคุณ",
    intro: "ขอบคุณที่ร่วมทีมกับน้องนายน์ กดปุ่มด้านล่างเพื่อยืนยันอีเมล แล้วจะขึ้นอันดับและรับรางวัลได้",
    button: "ยืนยันอีเมล",
    note: "ลิงก์ใช้ได้ 1 ชั่วโมง ถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร",
  },
  reset: {
    subject: "ตั้งรหัสผ่านใหม่",
    intro: "มีคำขอตั้งรหัสผ่านใหม่ของบัญชีนี้ กดปุ่มด้านล่างเพื่อตั้งรหัสผ่าน",
    button: "ตั้งรหัสผ่านใหม่",
    note: "ลิงก์ใช้ได้ 1 ชั่วโมง ถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้",
  },
};
const GAME = "นายน์นักสืบอวกาศ";
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function emailContent({ kind, link }: Pick<Email, "kind" | "link">) {
  const { subject, intro, button, note } = TEXT[kind];
  const href = escape(link);
  return {
    subject: `${subject} | ${GAME}`,
    text: `${intro}\n\n${button}: ${link}\n\n${note}\n\n${GAME}`,
    html: `<!doctype html><html lang="th"><body style="margin:0;padding:24px;background:#f3f4fa;font-family:'Leelawadee UI',Thonburi,Tahoma,sans-serif;color:#1b1d3a">
<div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border-radius:16px;font-size:16px;line-height:1.7">
<h1 style="margin:0 0 16px;font-size:22px">${subject}</h1>
<p style="margin:0 0 24px">${intro}</p>
<p style="margin:0 0 24px"><a href="${href}" style="display:inline-block;padding:12px 24px;background:#3b3fd8;color:#ffffff;border-radius:999px;text-decoration:none;font-weight:bold">${button}</a></p>
<p style="margin:0 0 8px;font-size:14px;color:#565a78">ถ้ากดปุ่มไม่ได้ ให้คัดลอกลิงก์นี้ไปเปิดในเบราว์เซอร์</p>
<p style="margin:0 0 24px;font-size:14px;word-break:break-all"><a href="${href}" style="color:#3b3fd8">${href}</a></p>
<p style="margin:0;font-size:14px;color:#565a78">${note}</p>
</div></body></html>`,
  };
}

/**
 * Sends through Resend when RESEND_API_KEY and EMAIL_FROM are set. Without them the link is printed locally,
 * and in production only the failure is logged. Errors never carry the address or the link.
 */
export async function sendEmail({ to, kind, link }: Email): Promise<void> {
  const settings = emailEnv();
  if (!settings) {
    if (process.env.NODE_ENV === "production") console.error("email: ยังไม่ได้ตั้งบริการส่งอีเมล จึงไม่ได้ส่ง", kind);
    else console.info(`[อีเมลจำลอง] ${TEXT[kind].subject}\n${link}`);
    return;
  }
  const request = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json",
      // The same key on the second try, so a reply lost on the way does not become two emails.
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({ from: settings.from, to: [to], ...emailContent({ kind, link }) }),
  };
  let reason = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1_000));
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", { ...request, signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      reason = error instanceof Error ? error.name : "network";
      continue;
    }
    if (response.ok) return;
    // Only the error's code is kept: its message can repeat the address.
    const { name } = (await response.json().catch(() => ({}))) as { name?: unknown };
    reason = `${response.status} ${typeof name === "string" ? name : ""}`.trim();
    if (response.status < 500 && name !== "rate_limit_exceeded") break;
  }
  throw new Error(`email ${kind}: ส่งไม่สำเร็จ (${reason})`);
}
