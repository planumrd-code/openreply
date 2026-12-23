import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db/client";
import { usesSecureCookies } from "@/lib/env";
import type {
  Prisma,
  LoginChallenge,
  LoginChallengeKind,
} from "@/app/generated/prisma/client";

const COOKIE: Record<LoginChallengeKind, string> = {
  EMAIL_CODE: "openreply-login-code",
  PASSKEY_LOGIN: "openreply-passkey-login",
  PASSKEY_REGISTER: "openreply-passkey-register",
};
const DAY_MS = 24 * 60 * 60 * 1000;

export function newChallengeId(): string {
  return randomBytes(32).toString("hex");
}

export async function saveChallenge(
  data: Pick<LoginChallenge, "id" | "kind" | "secret"> & {
    email?: string;
    userId?: string;
  },
  ttlMs: number,
  db: Prisma.TransactionClient = prisma
): Promise<void> {
  // Kept for a day rather than until expiry: recent rows are what the
  // limits on emailed codes count.
  await db.loginChallenge.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - DAY_MS) } },
  });
  await db.loginChallenge.create({
    data: { ...data, expiresAt: new Date(Date.now() + ttlMs) },
  });
  (await cookies()).set(COOKIE[data.kind], data.id, {
    httpOnly: true,
    sameSite: "strict",
    path: "/api",
    secure: usesSecureCookies(),
    maxAge: Math.ceil(ttlMs / 1000),
  });
}

export async function readChallengeId(
  kind: LoginChallengeKind
): Promise<string | null> {
  return (await cookies()).get(COOKIE[kind])?.value ?? null;
}

/** Takes a challenge out of the table. Only one caller can ever get it. */
export async function consumeChallenge(
  kind: LoginChallengeKind
): Promise<LoginChallenge | null> {
  const id = await readChallengeId(kind);
  if (!id) return null;
  const row = await prisma.loginChallenge.findUnique({ where: { id } });
  if (!row || row.kind !== kind) return null;
  const { count } = await prisma.loginChallenge.deleteMany({ where: { id } });
  return count === 1 && row.expiresAt > new Date() ? row : null;
}
