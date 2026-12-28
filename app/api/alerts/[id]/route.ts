import { NextRequest, NextResponse } from "next/server";
import { getCurrentWorkspaceId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";

export interface AlertDetails {
  id: string;
  instagramAccountId: string;
  kind: "COMMENT" | "MESSAGE";
  senderId: string;
  senderName: string | null;
  followsAccount: boolean | null;
  text: string;
  replied: boolean;
}

type RouteProps = { params: Promise<{ id: string }> };

/** What a tapped notification was about. */
export async function GET(_request: NextRequest, { params }: RouteProps) {
  const workspaceId = await getCurrentWorkspaceId();
  if (!workspaceId) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  const { id } = await params;
  const alert = await prisma.instagramAlert.findFirst({
    where: { id, instagramAccount: { workspaceId } },
  });
  if (!alert) return NextResponse.json({ success: false }, { status: 404 });
  // A campaign may have used up the one private message a comment allows.
  const answeredByCampaign =
    alert.kind === "COMMENT" &&
    (await prisma.dmLog.count({
      where: { workspaceId, commentId: alert.externalId, status: "SENT" },
    })) > 0;
  const data: AlertDetails = {
    id: alert.id,
    instagramAccountId: alert.instagramAccountId,
    kind: alert.kind,
    senderId: alert.senderId,
    senderName: alert.senderName,
    followsAccount: alert.followsAccount,
    text: alert.text,
    replied: Boolean(alert.repliedAt) || answeredByCampaign,
  };
  return NextResponse.json({ success: true, data });
}
