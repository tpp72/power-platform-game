import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** 32 bytes as base64 in REWARD_CODE_KEY. Losing the key loses every stored code. */
function codeKey(): Buffer {
  const key = Buffer.from(process.env.REWARD_CODE_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("REWARD_CODE_KEY ต้องเป็น base64 ของข้อมูล 32 ไบต์");
  return key;
}
export function encryptCode(code: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", codeKey(), iv);
  const body = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}
export function decryptCode(stored: string): string {
  const raw = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", codeKey(), raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}
