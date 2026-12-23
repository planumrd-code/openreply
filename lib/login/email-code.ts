import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { isEmailAllowedToSignIn, requireEnv } from "@/lib/env";
import { ensureWorkspaceForUser } from "@/lib/workspace";
import {
  newChallengeId,
  readChallengeId,
  saveChallenge,
} from "@/lib/login/challenge";

export const CODE_TTL_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODES_PER_HOUR = 6;
export const MAX_CODES_PER_DAY = 20;
const RESEND_COOLDOWN_MS = 30_000;
const HOUR_MS = 60 * 60 * 1000;

function hashCode(challengeId: string, code: string): string {
  return createHmac("sha256", requireEnv("NEXTAUTH_SECRET"))
    .update(`login-code:${challengeId}:${code}`)
    .digest("hex");
}

/**
 * Creates a code and hands it to `send`. An address that may not sign in goes
 * through the same steps without an email, so the answer never reveals which
 * addresses have access.
 */
export async function requestLoginCode(
  rawEmail: string,
  send: (email: string, code: string) => Promise<void>
): Promise<"sent" | "rate_limited"> {
  const email = rawEmail.trim().toLowerCase();
  const id = newChallengeId();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");

  const saved = await prisma.$transaction(async (tx) => {
    // One request per address at a time, so parallel requests cannot all read
    // the same count and get past the limits.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`login-code:${email}`}))`;
    const now = Date.now();
    const recent = await tx.loginChallenge.findMany({
      where: {
        kind: "EMAIL_CODE",
        email,
        createdAt: { gt: new Date(now - 24 * HOUR_MS) },
      },
      select: { createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    const age = (row: { createdAt: Date }) => now - row.createdAt.getTime();
    if (
      recent.length >= MAX_CODES_PER_DAY ||
      recent.filter((row) => age(row) < HOUR_MS).length >= MAX_CODES_PER_HOUR ||
      (recent[0] && age(recent[0]) < RESEND_COOLDOWN_MS)
    ) {
      return false;
    }
    await saveChallenge(
      { id, kind: "EMAIL_CODE", email, secret: hashCode(id, code) },
      CODE_TTL_MINUTES * 60 * 1000,
      tx
    );
    return true;
  });
  if (!saved) return "rate_limited";

  if (isEmailAllowedToSignIn(email)) await send(email, code);
  return "sent";
}

/** Returns the signed-in user's id, creating the account on first sign-in. */
export async function verifyLoginCode(
  code: string
): Promise<{ userId: string } | { error: "invalid" | "expired" }> {
  const id = await readChallengeId("EMAIL_CODE");
  if (!id) return { error: "expired" };

  // Spend the attempt before comparing, in one statement, so parallel guesses
  // cannot get past the limit.
  const { count } = await prisma.loginChallenge.updateMany({
    where: {
      id,
      kind: "EMAIL_CODE",
      expiresAt: { gt: new Date() },
      attempts: { lt: MAX_CODE_ATTEMPTS },
    },
    data: { attempts: { increment: 1 } },
  });
  const row = count
    ? await prisma.loginChallenge.findUnique({ where: { id } })
    : null;
  if (!row?.email) return { error: "expired" };

  const matches = timingSafeEqual(
    Buffer.from(hashCode(id, code)),
    Buffer.from(row.secret)
  );
  if (!matches || !isEmailAllowedToSignIn(row.email)) {
    return { error: row.attempts >= MAX_CODE_ATTEMPTS ? "expired" : "invalid" };
  }

  // Single use: whoever expires the row signs in. It stays in the table so it
  // still counts toward the limits.
  const used = await prisma.loginChallenge.updateMany({
    where: { id, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date(0) },
  });
  if (used.count !== 1) return { error: "expired" };

  const existing = await prisma.user.findUnique({ where: { email: row.email } });
  const user = existing
    ? existing.emailVerified
      ? existing
      : await prisma.user.update({
          where: { id: existing.id },
          data: { emailVerified: new Date() },
        })
    : await prisma.user.create({
        data: { email: row.email, emailVerified: new Date() },
      });
  // Same step Auth.js runs from its createUser event.
  if (!existing) await ensureWorkspaceForUser(user.id, user.email);
  return { userId: user.id };
}
