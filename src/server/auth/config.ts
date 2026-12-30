import "server-only";
import type { PublicConfig } from "../../shared/api-types.ts";

/** Change this when the terms text changes: every member must then accept again. */
export const TERMS_VERSION = "2026-12-draft";

const pair = (id: string | undefined, secret: string | undefined) =>
  id && secret ? { clientId: id, clientSecret: secret } : undefined;

export function authEnv(env: Record<string, string | undefined> = process.env) {
  const production = env.NODE_ENV === "production";
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!secret && production) throw new Error("ยังไม่ได้ใส่ BETTER_AUTH_SECRET");
  const vercelUrls = [env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_BRANCH_URL, env.VERCEL_URL]
    .filter((host): host is string => Boolean(host)).map((host) => `https://${host}`);
  const deployment = env.VERCEL_ENV === "production" ? vercelUrls[0] : vercelUrls.at(-1);
  const baseURL = env.BETTER_AUTH_URL?.trim() || deployment || "http://localhost:3000";
  return {
    secret: secret ?? "local-development-only-not-a-real-secret",
    baseURL,
    trustedOrigins: [...new Set([baseURL, ...vercelUrls])],
    google: pair(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    facebook: pair(env.FACEBOOK_CLIENT_ID, env.FACEBOOK_CLIENT_SECRET),
  };
}

/** Null until both values are set; nothing is sent then. */
export function emailEnv(env: Record<string, string | undefined> = process.env) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

export function publicConfig(): PublicConfig {
  const { google, facebook } = authEnv();
  return {
    terms_version: TERMS_VERSION,
    sign_in: { email: true, google: Boolean(google), facebook: Boolean(facebook) },
    email_delivery: emailEnv() !== null,
  };
}
