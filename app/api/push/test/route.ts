import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sendPush } from "@/lib/alerts/push";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { getI18n } from "@/lib/i18n/server";

export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false }, { status: 401 });
  const body = z
    .object({ endpoint: z.string().min(1) })
    .safeParse(await request.json().catch(() => null));
  const device = body.success
    ? await prisma.pushSubscription.findFirst({
        where: { userId, endpoint: body.data.endpoint },
      })
    : null;
  if (!device) return NextResponse.json({ success: false }, { status: 404 });
  const { t } = await getI18n();
  const sent = await sendPush(device, {
    title: "OpenReply",
    body: t("Notifications work on this device."),
    url: "/inbox",
    tag: "test",
  });
  return NextResponse.json({ success: sent }, { status: sent ? 200 : 502 });
}
