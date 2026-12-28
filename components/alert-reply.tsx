"use client";

import { useState } from "react";
import type { AlertDetails } from "@/app/api/alerts/[id]/route";
import { useI18n } from "@/lib/i18n/provider";

/**
 * What opens from a notification when there is no conversation yet, which is
 * the usual case for a comment: the text, and a box to answer in private.
 */
export function AlertReply({
  alert,
  onOpenChat,
  onClose,
  onSent,
}: {
  alert: AlertDetails;
  /** Set when this person already has a conversation. */
  onOpenChat?: () => void;
  onClose: () => void;
  onSent: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(alert.replied);
  const [error, setError] = useState<string | null>(null);
  const isComment = alert.kind === "COMMENT";

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`/api/alerts/${alert.id}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const result = await response.json();
      if (result.success || result.code === "already_replied") {
        if (result.success) setDraft("");
        if (isComment) setSent(true);
        onSent();
      } else if (result.code === "unconfirmed") {
        setError(t("Instagram did not confirm the message. Check the chat in Instagram before trying again."));
      } else {
        setError(result.error ?? t("Failed to send message"));
      }
    } catch {
      setError(t("Failed to send message"));
    }
    setSending(false);
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">
        <button type="button" onClick={onClose} className="-ml-1 min-h-11 shrink-0 rounded-lg border border-border px-3 text-foreground hover:bg-surface-hover">
          <span aria-hidden="true">← </span>
          {t("Back")}
        </button>
        <span className="truncate">{alert.senderName ? `@${alert.senderName}` : t("Someone")}</span>
        {onOpenChat && (
          <button type="button" onClick={onOpenChat} className="order-last ml-auto shrink-0 rounded px-2 py-1 font-medium text-accent hover:underline">
            {t("Open chat")}
          </button>
        )}
        {alert.followsAccount === false && (
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted">
            {t("Doesn’t follow you")}
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        <p className="text-xs text-muted">{isComment ? t("Commented on your post") : t("Wrote to you")}</p>
        <div className="max-w-[75%] whitespace-pre-wrap break-words rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground">
          {alert.text || t("Sent a photo, audio or other content")}
        </div>
      </div>
      <div className="shrink-0 border-t border-border p-3">
        {error && <p role="alert" className="mb-2 text-xs text-error">{error}</p>}
        {sent ? (
          <p role="status" className="text-sm text-muted">
            {t("Private reply sent. The chat opens here once they answer.")}
          </p>
        ) : (
          <>
            {isComment && (
              <p className="mb-2 text-xs text-muted">
                {t("Instagram allows one private message per comment. To keep chatting, they have to answer it.")}
              </p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={2}
                maxLength={1000}
                aria-label={t("Write a private reply")}
                placeholder={t("Write a private reply")}
                className="max-h-32 min-h-[40px] flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-base text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={sending || !draft.trim()}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {sending ? t("Sending…") : t("Send")}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
