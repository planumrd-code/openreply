import { prisma } from "@/lib/db/client";
import { isEmailAllowedToSignIn } from "@/lib/env";
import { createI18n, resolveLocale, type I18n } from "@/lib/i18n";
import {
  createInstagramContext,
  getUserFollowStatus,
  resolveRecipientName,
} from "@/lib/instagram/provider";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import { sendPush, type PushPayload } from "@/lib/alerts/push";
import type { AlertJob } from "@/lib/alerts/queue";

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 30;
// A viral post must not turn into hundreds of notifications.
export const COMMENT_BURST_LIMIT = 20;
const COMMENT_BURST_WINDOW_MS = 10 * 60 * 1000;
const MAX_BODY = 300;

/** Same rules the DM worker uses to pick campaigns for a comment. */
async function matchesCampaign(job: AlertJob): Promise<boolean> {
  const campaigns = await prisma.automation.findMany({
    where: {
      instagramAccountId: job.accountId,
      isActive: true,
      OR: [
        { matchAnyPost: true },
        {
          postId: {
            in: [job.mediaId, job.originalMediaId].filter(
              (id): id is string => Boolean(id)
            ),
          },
        },
      ],
    },
    select: { matchAnyWord: true, keywords: true, wholeWordMatch: true },
  });
  return campaigns.some(
    (campaign) =>
      campaign.matchAnyWord ||
      matchKeywords(job.text, campaign.keywords, campaign.wholeWordMatch)
        .matched
  );
}

export async function deliverAlert(job: AlertJob): Promise<void> {
  const account = await prisma.instagramAccount.findUnique({
    where: { id: job.accountId },
    include: {
      workspace: {
        select: {
          _count: { select: { instagramAccounts: true } },
          members: {
            select: {
              user: { select: { email: true, pushSubscriptions: true } },
            },
          },
        },
      },
    },
  });
  if (!account) return;

  // Read on every alert, so someone who lost access stops receiving at once.
  let devices = account.workspace.members
    .filter(({ user }) => isEmailAllowedToSignIn(user.email))
    .flatMap(({ user }) => user.pushSubscriptions);
  if (job.kind === "COMMENT") {
    devices = devices.filter((device) => device.level !== "MESSAGES");
    if (
      devices.some((device) => device.level === "CAMPAIGN") &&
      !(await matchesCampaign(job))
    ) {
      devices = devices.filter((device) => device.level === "ALL");
    }
  }
  if (devices.length === 0) return;

  const recentComments =
    job.kind === "COMMENT"
      ? await prisma.instagramAlert.count({
          where: {
            instagramAccountId: account.id,
            kind: "COMMENT",
            createdAt: { gt: new Date(Date.now() - COMMENT_BURST_WINDOW_MS) },
          },
        })
      : 0;
  if (recentComments > COMMENT_BURST_LIMIT) return;

  // Claims the event: a repeated webhook, or the comment sweep finding the same
  // comment, stops here.
  const [alert] = await prisma.instagramAlert.createManyAndReturn({
    data: {
      instagramAccountId: account.id,
      kind: job.kind,
      externalId: job.externalId,
      senderId: job.senderId,
      senderName: job.senderName,
      mediaId: job.mediaId,
      text: job.text,
    },
    skipDuplicates: true,
  });
  if (!alert) return;

  await prisma.instagramAlert.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - KEEP_DAYS * DAY_MS) } },
  });

  if (recentComments === COMMENT_BURST_LIMIT) {
    await Promise.all(
      devices.map((device) => {
        const { t } = createI18n(resolveLocale(device.locale));
        return sendPush(device, {
          title: t("Many new comments on @{account}", {
            account: account.username,
          }),
          body: t("Comment alerts are paused for a few minutes. Messages still arrive."),
          url: "/inbox",
          tag: `burst-${account.id}`,
        });
      })
    );
    return;
  }

  // Extra detail only. Instagram often will not say for a first comment.
  let senderName = job.senderName ?? null;
  let followsAccount: boolean | null = null;
  try {
    const context = await createInstagramContext(account);
    [senderName, followsAccount] = await Promise.all([
      senderName ??
        resolveRecipientName({
          context,
          workspaceId: account.workspaceId,
          recipientId: job.senderId,
        }),
      getUserFollowStatus({ context, recipientId: job.senderId }),
    ]);
    await prisma.instagramAlert.update({
      where: { id: alert.id },
      data: { senderName, followsAccount },
    });
  } catch (error) {
    console.warn("[Alerts] Could not read the sender's profile:", error);
  }

  await Promise.all(
    devices.map((device) =>
      sendPush(
        device,
        buildPush(createI18n(resolveLocale(device.locale)), {
          ...job,
          alertId: alert.id,
          senderName,
          followsAccount,
          accountName:
            account.workspace._count.instagramAccounts > 1
              ? account.username
              : null,
        })
      )
    )
  );
}

export function buildPush(
  { t }: Pick<I18n, "t">,
  alert: Pick<AlertJob, "kind" | "text" | "senderId" | "accountId"> & {
    alertId: string;
    senderName: string | null;
    followsAccount: boolean | null;
    /** Set when there is more than one account to tell apart. */
    accountName: string | null;
  }
): PushPayload {
  const name = alert.senderName ? `@${alert.senderName}` : t("Someone");
  const title = [
    alert.kind === "COMMENT" ? t("{name} commented", { name }) : name,
    alert.followsAccount === false ? t("Doesn’t follow you") : null,
    alert.accountName ? `→ @${alert.accountName}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const text =
    alert.text || (alert.kind === "MESSAGE" ? t("Sent a photo, audio or other content") : "");
  return {
    title,
    body: text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}…` : text,
    url: `/inbox?alert=${alert.alertId}`,
    tag: `${alert.kind}-${alert.accountId}-${alert.senderId}`,
  };
}
