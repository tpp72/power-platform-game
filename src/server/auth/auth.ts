import "server-only";
import { waitUntil } from "@vercel/functions";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { anonymous, twoFactor } from "better-auth/plugins";
import type { Db } from "mongodb";
import { getAppDb } from "../../db/app.ts";
import { Data } from "../data/table.ts";
import { authEnv } from "./config.ts";
import { sendEmail } from "./email.ts";
import { linkGuest } from "./link-guest.ts";

function createAuth(db: Db) {
  const { secret, baseURL, trustedOrigins, google, facebook } = authEnv();
  return betterAuth({
    appName: "Power Platform กับน้องนายน์",
    baseURL, basePath: "/api/v1/auth", secret, trustedOrigins,
    database: mongodbAdapter(db, { client: db.client }),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true, minPasswordLength: 8, revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => sendEmail({ to: user.email, kind: "reset", link: url }),
    },
    emailVerification: {
      sendOnSignUp: true, autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => sendEmail({ to: user.email, kind: "verify", link: url }),
    },
    // Facebook does not say whether an email is confirmed, so those members confirm it by link like email sign-ups,
    // and it is not a trusted provider: a matching address alone must not open an existing account.
    socialProviders: { ...(google ? { google } : {}), ...(facebook ? { facebook } : {}) },
    // Guests start at POST /guest, which counts calls and creates the profile.
    // Accounts are deleted through DELETE /me, and names live in user_profile.
    session: { additionalFields: { twoFactorVerified: { type: "boolean", required: false, defaultValue: false, input: false } } },
    disabledPaths: ["/sign-in/anonymous", "/delete-anonymous-user", "/delete-user", "/update-user"],
    databaseHooks: {
      // Real names and photos from Google or Facebook are not needed, so they are not kept.
      user: { create: { before: async (user) => ({ data: { ...user, name: "player", image: null } }) } },
      // A session made by entering a code carries that fact. The plugin itself only asks for a code after an
      // email sign-in, so a Google or Facebook session starts without the mark and must confirm at /admin/verify.
      session: {
        create: {
          before: async (session, context) =>
            ({ data: { ...session, twoFactorVerified: /^\/two-factor\/verify-(totp|backup-code)$/.test(context?.path ?? "") } }),
        },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] },
      // Emails go out after the reply, so the time taken does not show whether an address has an account.
      backgroundTasks: { handler: waitUntil },
    },
    plugins: [
      twoFactor({ issuer: "Power Platform Game", allowPasswordless: true }),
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
  // Someone holding only a staff member's Google account must not be able to turn the second step off.
  if (/\/two-factor\/(disable|generate-backup-codes|get-totp-uri)$/.test(new URL(request.url).pathname)) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (session?.user.twoFactorEnabled && !session.session.twoFactorVerified) {
      return Response.json({ code: "TWO_FACTOR_REQUIRED", message: "Confirm the second step first" }, { status: 403 });
    }
  }
  const cookie = request.headers.get("cookie") ?? "";
  const signsIn = /\/auth\/(sign-in|sign-up|callback|verify-email)(\/|$)/.test(new URL(request.url).pathname);
  if (!signsIn || !cookie.includes("session_token=") || (await auth.api.getSession({ headers: request.headers }))) {
    return auth.handler(request);
  }
  const headers = new Headers(request.headers);
  // Other cookies stay: signing in with Google or Facebook keeps its state in one.
  headers.set("cookie", cookie.split(/;\s*/).filter((part) => !/session_(token|data)/.test(part.split("=")[0]!)).join("; "));
  return auth.handler(new Request(request, { headers }));
}

/** Checks an authenticator or backup code for the session in use, and marks the session as confirmed. */
export async function confirmSecondStep(headers: Headers, code: { totp: string } | { backup: string }): Promise<string[] | null> {
  const auth = await getAuth();
  try {
    const { response, headers: changed } = "totp" in code
      ? await auth.api.verifyTOTP({ headers, body: { code: code.totp }, returnHeaders: true })
      : await auth.api.verifyBackupCode({ headers, body: { code: code.backup }, returnHeaders: true });
    if (!response.token) return null;
    await (await auth.$context).internalAdapter.updateSession(response.token, { twoFactorVerified: true });
    return changed.getSetCookie();
  } catch (error) {
    if (error instanceof APIError) return null;
    throw error;
  }
}
