import { parseCommentEvents } from "@/lib/meta/webhook";
import type { AlertJob } from "@/lib/alerts/queue";

type Payload = Parameters<typeof parseCommentEvents>[0];

/**
 * Comments and messages worth a notification. Unlike parseMessageEvents, which
 * feeds keyword replies, this keeps photos, voice notes and other messages
 * without text: there is nothing to match in them, but someone did write.
 */
export function parseAlertEvents(
  payload: Payload
): (Omit<AlertJob, "accountId"> & { instagramId: string })[] {
  const comments = parseCommentEvents(payload).map((event) => ({
    instagramId: event.instagramAccountId,
    kind: "COMMENT" as const,
    externalId: event.commentId,
    senderId: event.commenterId,
    senderName: event.commenterName,
    text: event.commentText,
    mediaId: event.mediaId,
    originalMediaId: event.originalMediaId,
  }));

  const messages = payload.entry.flatMap((entry) =>
    (entry.messaging ?? []).flatMap(({ sender, message }) => {
      if (!message?.mid || !sender?.id || sender.id === entry.id) return [];
      if (message.is_echo || message.is_deleted) return [];
      return [
        {
          instagramId: entry.id,
          kind: "MESSAGE" as const,
          externalId: message.mid,
          senderId: sender.id,
          text: message.text?.trim() ?? "",
        },
      ];
    })
  );
  return [...comments, ...messages];
}
