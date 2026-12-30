import "server-only";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { anonymous } from "better-auth/plugins";
import type { Db } from "mongodb";
import { getAppDb } from "../../db/app.ts";
import { Data } from "../data/table.ts";
import { authEnv } from "./config.ts";
import { sendEmail } from "./email.ts";
import { linkGuest } from "./link-guest.ts";

function createAuth(db: Db) {
  const { secret, baseURL, trustedOrigins, google, microsoft } = authEnv();
  return betterAuth({
    appName: "Power Platform กับน้องนายน์",
    baseURL, basePath: "/api/v1/auth", secret, trustedOrigins,
    database: mongodbAdapter(db, { client: db.client }),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true, minPasswordLength: 8, revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => sendEmail({ to: user.email, subject: "ตั้งรหัสผ่านใหม่", link: url }),
    },
    emailVerification: {
      sendOnSignUp: true, autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => sendEmail({ to: user.email, subject: "ยืนยันอีเมล", link: url }),
    },
    socialProviders: { ...(google ? { google } : {}), ...(microsoft ? { microsoft } : {}) },
    // Guests start at POST /guest, which counts calls and creates the profile.
    // Accounts are deleted through DELETE /me, and names live in user_profile.
    disabledPaths: ["/sign-in/anonymous", "/delete-anonymous-user", "/delete-user", "/update-user"],
    databaseHooks: {
      // Real names and photos from Google or Microsoft are not needed, so they are not kept.
      user: { create: { before: async (user) => ({ data: { ...user, name: "player", image: null } }) } },
    },
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] } },
    plugins: [
      anonymous({
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          await linkGuest(new Data(db), anonymousUser.user.id, newUser.user.id, newUser.user.emailVerified);
        },
      }),
    ],
  });
}
export type Auth = ReturnType<typeof createAuth>;

const store = globalThis as typeof globalThis & { gameAuth?: { db: Db["client"]; auth: Auth } };

export async function getAuth(): Promise<Auth> {
  const db = await getAppDb();
  if (store.gameAuth?.db !== db.client) store.gameAuth = { db: db.client, auth: createAuth(db) };
  return store.gameAuth.auth;
}

/** Signs an account out on every device. */
export async function revokeSessions(authUserId: string): Promise<void> {
  await (await (await getAuth()).$context).internalAdapter.deleteUserSessions(authUserId);
}

/**
 * Passes a request to Better Auth. A session cookie that no longer works is taken out of sign-in requests first:
 * the anonymous plugin (1.7) would otherwise clear the new session together with the old one.
 */
export async function handleAuth(request: Request): Promise<Response> {
  const auth = await getAuth();
  const cookie = request.headers.get("cookie") ?? "";
  const signsIn = /\/auth\/(sign-in|sign-up|callback|verify-email)(\/|$)/.test(new URL(request.url).pathname);
  if (!signsIn || !cookie.includes("session_token=") || (await auth.api.getSession({ headers: request.headers }))) {
    return auth.handler(request);
  }
  const headers = new Headers(request.headers);
  // Other cookies stay: signing in with Google or Microsoft keeps its state in one.
  headers.set("cookie", cookie.split(/;\s*/).filter((part) => !/session_(token|data)/.test(part.split("=")[0]!)).join("; "));
  return auth.handler(new Request(request, { headers }));
}
