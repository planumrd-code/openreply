import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentWorkspaceId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { isConfirmedSendRejection } from "@/lib/instagram/delivery-errors";
import {
  createInstagramContext,
  MetaApiError,
  sendDirectMessage,
  sendPrivateReply,
} from "@/lib/instagram/provider";

type RouteProps = { params: Promise<{ id: string }> };

/** Answers the person behind a notification, before a conversation is listed. */
export async function POST(request: NextRequest, { params }: RouteProps) {
  const workspaceId = await getCurrentWorkspaceId();
  if (!workspaceId) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  const body = z
    .object({ text: z.string().trim().min(1).max(1000) })
    .safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ success: false }, { status: 400 });
  }
  const { id } = await params;
  const alert = await prisma.instagramAlert.findFirst({
    where: { id, instagramAccount: { workspaceId } },
    include: { instagramAccount: true },
  });
  if (!alert) return NextResponse.json({ success: false }, { status: 404 });

  // Instagram allows one private message per comment. Claim it first so a
  // double tap cannot send two.
  if (alert.kind === "COMMENT") {
    const { count } = await prisma.instagramAlert.updateMany({
      where: { id, repliedAt: null },
      data: { repliedAt: new Date() },
    });
    if (count === 0) {
      return NextResponse.json(
        { success: false, code: "already_replied" },
        { status: 409 }
      );
    }
  }

  const account = alert.instagramAccount;
  try {
    const context = await createInstagramContext(account);
    if (alert.kind === "COMMENT") {
      await sendPrivateReply({
        context,
        instagramAccountId: account.instagramId,
        commentId: alert.externalId,
        postId: alert.mediaId ?? undefined,
        message: body.data.text,
      });
    } else {
      await sendDirectMessage({
        context,
        instagramAccountId: account.instagramId,
        userId: alert.senderId,
        message: body.data.text,
      });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[Alerts] Reply failed:", error);
    const rejected = isConfirmedSendRejection(error);
    // Keep the claim when it may have been delivered anyway.
    if (alert.kind === "COMMENT" && rejected) {
      await prisma.instagramAlert.update({
        where: { id },
        data: { repliedAt: null },
      });
    }
    return NextResponse.json(
      {
        success: false,
        code: rejected ? "rejected" : "unconfirmed",
        // Instagram's own wording, as in the inbox: usually a closed window.
        error: error instanceof MetaApiError ? error.message : undefined,
      },
      { status: 502 }
    );
  }
}
