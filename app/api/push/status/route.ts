import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";

// POST because the endpoint is a secret address and must stay out of URLs.
export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false }, { status: 401 });
  const body = z
    .object({ endpoint: z.string().min(1) })
    .safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const device = await prisma.pushSubscription.findFirst({
    where: { userId, endpoint: body.data.endpoint },
    select: { level: true },
  });
  return NextResponse.json({ success: true, data: device });
}
