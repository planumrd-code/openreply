import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db/client";
import { usesSecureCookies } from "@/lib/env";

const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

/**
 * Signs the user in by writing the same database session and cookie Auth.js
 * writes, so auth() and every existing page work unchanged. lib/auth.ts sets
 * useSecureCookies from the same helper, which keeps the cookie names equal.
 */
export async function startSession(userId: string): Promise<void> {
  const sessionToken = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_MAX_AGE_S * 1000);
  await prisma.session.create({ data: { sessionToken, userId, expires } });

  const secure = usesSecureCookies();
  (await cookies()).set(
    `${secure ? "__Secure-" : ""}authjs.session-token`,
    sessionToken,
    { httpOnly: true, sameSite: "lax", path: "/", secure, expires }
  );
}
