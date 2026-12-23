import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { credentialSchema } from "@/lib/login/credential-schema";
import { finishPasskeyRegistration } from "@/lib/login/passkey";
import type { RegistrationResponseJSON } from "@simplewebauthn/types";

const unauthorized = () =>
  NextResponse.json({ success: false }, { status: 401 });

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return unauthorized();
  const passkeys = await prisma.passkey.findMany({
    where: { userId },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({ success: true, data: passkeys });
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  credential: credentialSchema,
});

export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return unauthorized();
  const body = createSchema.safeParse(await request.json().catch(() => null));
  const added =
    body.success &&
    (await finishPasskeyRegistration(
      userId,
      body.data.credential as unknown as RegistrationResponseJSON,
      body.data.name
    ).catch((error) => {
      console.warn("[Passkeys] Registration rejected:", error);
      return false;
    }));
  return NextResponse.json(
    { success: added },
    { status: added ? 200 : 400 }
  );
}

export async function DELETE(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return unauthorized();
  const body = z
    .object({ id: z.string().min(1) })
    .safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  // Scoped to the signed-in user, so nobody can remove another person's key.
  const { count } = await prisma.passkey.deleteMany({
    where: { id: body.data.id, userId },
  });
  return NextResponse.json(
    { success: count === 1 },
    { status: count === 1 ? 200 : 404 }
  );
}
