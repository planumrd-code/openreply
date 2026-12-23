import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { verifyLoginCode } from "@/lib/login/email-code";
import { startSession } from "@/lib/login/session";

const schema = z.object({ code: z.string().regex(/^\d{6}$/) });

export async function POST(request: NextRequest) {
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { success: false, error: "invalid" },
      { status: 400 }
    );
  }
  const result = await verifyLoginCode(body.data.code);
  if ("error" in result) {
    return NextResponse.json(
      { success: false, error: result.error },
      { status: 401 }
    );
  }
  await startSession(result.userId);
  const passkeys = await prisma.passkey.count({
    where: { userId: result.userId },
  });
  return NextResponse.json({ success: true, hasPasskey: passkeys > 0 });
}
