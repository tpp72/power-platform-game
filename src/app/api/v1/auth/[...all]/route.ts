import { connection } from "next/server";
import { handleAuth } from "@/server/auth/auth";
import { errorResponse } from "@/server/http/route";

/** Sign-up, sign-in, verification and password reset are handled by Better Auth. */
async function handler(request: Request): Promise<Response> {
  await connection();
  try {
    return await handleAuth(request);
  } catch (error) {
    return errorResponse(error, request);
  }
}
export { handler as GET, handler as POST };
