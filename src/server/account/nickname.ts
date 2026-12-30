/** Starter list. The team should extend it before launch. */
const BANNED = [
  "admin", "แอดมิน", "ผู้ดูแล", "microsoft", "ไมโครซอฟท์",
  "fuck", "shit", "bitch", "nigger", "cunt",
  "ควย", "เหี้ย", "สัส", "เย็ด", "หี", "แม่ง", "กะหรี่", "ระยำ",
];
/** Short words that also occur inside harmless ones, so only the whole name is compared. */
const WHOLE_ONLY = new Set(["หี"]);

export type NicknameProblem = "length" | "characters" | "banned";

/** Returns the cleaned name and the key used for uniqueness, or what is wrong with it. */
export function checkNickname(input: string): { nickname: string; key: string } | { problem: NicknameProblem } {
  const nickname = input.normalize("NFC").trim().replace(/ {2,}/g, " ");
  const length = [...nickname].length;
  if (length < 3 || length > 20) return { problem: "length" };
  // Letters, Thai vowels and tone marks, digits, single spaces, and _ - . only. No invisible characters.
  if (!/^[\p{L}\p{M}\p{Nd}_\-. ]+$/u.test(nickname) || !/[\p{L}\p{Nd}]/u.test(nickname) || /\p{M}{4,}/u.test(nickname)) {
    return { problem: "characters" };
  }
  const key = nickname.toLowerCase();
  const squeezed = key.replace(/[_\-. ]/g, "");
  const banned = BANNED.some((word) => (WHOLE_ONLY.has(word) ? squeezed === word : squeezed.includes(word)));
  return banned ? { problem: "banned" } : { nickname, key };
}
