import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPushKeys, isPushEndpoint } from "@/lib/alerts/push";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { getI18n } from "@/lib/i18n/server";

const MAX_DEVICES = 20;
const unauthorized = () =>
  NextResponse.json({ success: false }, { status: 401 });

const subscribeSchema = z.object({
  level: z.enum(["ALL", "CAMPAIGN", "MESSAGES"]),
  subscription: z.object({
    endpoint: z.string().max(2048).refine(isPushEndpoint),
    keys: z.object({
      p256dh: z.string().regex(/^[\w-]{80,100}=*$/),
      auth: z.string().regex(/^[\w-]{20,30}=*$/),
    }),
  }),
});

/** The public key a browser needs in order to subscribe. */
export async function GET() {
  if (!(await getCurrentUserId())) return unauthorized();
  const { publicKey } = await getPushKeys();
  return NextResponse.json({ success: true, data: { publicKey } });
}

/** Subscribes this device, or changes what it receives. */
export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return unauthorized();
  const body = subscribeSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const { endpoint, keys } = body.data.subscription;
  const others = await prisma.pushSubscription.count({
    where: { userId, endpoint: { not: endpoint } },
  });
  if (others >= MAX_DEVICES) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  // The endpoint identifies the device, so whoever signed in on it last is the
  // one who gets its notifications.
  const data = {
    userId,
    p256dh: keys.p256dh,
    auth: keys.auth,
    level: body.data.level,
    locale: (await getI18n()).locale,
  };
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, ...data },
    update: data,
  });
  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return unauthorized();
  const body = z
    .object({ endpoint: z.string().min(1) })
    .safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  await prisma.pushSubscription.deleteMany({
    where: { userId, endpoint: body.data.endpoint },
  });
  return NextResponse.json({ success: true });
}
