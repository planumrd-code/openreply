import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { getCurrentWorkspaceId } from "@/lib/auth";
import {
  releaseWorkspaceDMReservation,
  reserveWorkspaceDMSend,
} from "@/lib/billing/usage";
import { scheduleFollowUp, sendRevealDirectMessage } from "@/lib/campaigns/reveal";
import { prisma } from "@/lib/db/client";
import {
  classifySendError,
  isConfirmedSendRejection,
} from "@/lib/instagram/delivery-errors";
import { createInstagramContext, MetaApiError } from "@/lib/instagram/provider";
import { TRACKED_LINK_ORDER } from "@/lib/tracking/link-order";

const bodySchema = z.object({
  automationId: z.string().min(1),
  recipientId: z.string().min(1).max(100),
  recipientName: z.string().max(100).nullish(),
  // Made by the browser for each press of Send, so a repeat cannot send twice.
  requestId: z.string().uuid(),
});

/**
 * Send a campaign's link message to someone in the inbox, by hand. It skips the
 * opening DM and the follow gate: the person has already written, and whoever
 * presses the button has decided to send it.
 */
export async function POST(request: NextRequest) {
  const workspaceId = await getCurrentWorkspaceId();
  if (!workspaceId) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const { automationId, recipientId, requestId } = body.data;
  const recipientName = body.data.recipientName ?? null;

  // Active only: a paused campaign would never send its follow-up.
  const automation = await prisma.automation.findFirst({
    where: { id: automationId, workspaceId, isActive: true },
    include: {
      instagramAccount: true,
      trackedLinks: {
        select: { slug: true, label: true, destinationUrl: true },
        orderBy: TRACKED_LINK_ORDER,
      },
    },
  });
  if (!automation) {
    return NextResponse.json(
      { success: false, code: "not_found" },
      { status: 404 }
    );
  }

  const usage = await reserveWorkspaceDMSend(workspaceId);
  if (!usage.allowed) {
    return NextResponse.json(
      { success: false, code: "limit" },
      { status: 429 }
    );
  }
  const release = () =>
    releaseWorkspaceDMReservation(workspaceId, usage.periodStart);

  // Claimed before sending: the unique key turns away a repeated request.
  let logId: string;
  try {
    const log = await prisma.dmLog.create({
      data: {
        workspaceId,
        automationId,
        instagramAccountId: automation.instagramAccountId,
        commenterId: recipientId,
        commenterName: recipientName,
        commentText: "(sent from inbox)",
        commentId: `inbox:${requestId}`,
        attempts: 1,
        dmDeliveryUnconfirmed: true,
      },
      select: { id: true },
    });
    logId = log.id;
  } catch (error) {
    await release();
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { success: false, code: "already_sent" },
        { status: 409 }
      );
    }
    throw error;
  }

  try {
    await sendRevealDirectMessage({
      accessToken: await createInstagramContext(automation.instagramAccount),
      automation,
      userId: recipientId,
      commenterName: recipientName,
      context: "inbox",
    });
  } catch (originalError) {
    const error = classifySendError(originalError);
    const rejected = isConfirmedSendRejection(error);
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[Campaign] Send from inbox failed:", message);
    if (rejected) await release();
    await prisma.dmLog.update({
      where: { id: logId },
      data: {
        status: "FAILED",
        errorMessage: message,
        dmDeliveryUnconfirmed: !rejected,
      },
    });
    return NextResponse.json(
      {
        success: false,
        code: /outside of allowed window/i.test(message)
          ? "window_closed"
          : rejected
            ? "rejected"
            : "unconfirmed",
        error: error instanceof MetaApiError ? message : undefined,
      },
      { status: 502 }
    );
  }

  await prisma.dmLog.update({
    where: { id: logId },
    data: { status: "SENT", dmSentAt: new Date(), dmDeliveryUnconfirmed: false },
  });
  // The link is already delivered: a queue problem must not read as a failed
  // send, or it would be sent again.
  await scheduleFollowUp(automation, recipientId, recipientName).catch((error) =>
    console.error("[Campaign] Could not schedule the follow-up:", error)
  );
  return NextResponse.json({ success: true });
}
