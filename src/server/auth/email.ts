import "server-only";

export interface Email { to: string; subject: string; link: string }

/**
 * No email service has been chosen yet. Locally the link is printed so sign-up can be tested.
 * Elsewhere only the failure is logged, never the address or the link.
 * When a service is chosen, send here and set `email_delivery` in config.ts.
 */
export async function sendEmail({ subject, link }: Email): Promise<void> {
  if (process.env.NODE_ENV === "production") console.error("email: ยังไม่ได้ตั้งบริการส่งอีเมล จึงไม่ได้ส่ง", subject);
  else console.info(`[อีเมลจำลอง] ${subject}\n${link}`);
}
