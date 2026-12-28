"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/provider";

interface CampaignOption {
  id: string;
  name: string;
  dmMessage: string;
  isActive: boolean;
}

/** Picks an active campaign and sends its link message to the open chat. */
export function SendCampaign({
  instagramAccountId,
  recipientId,
  recipientName,
  onSent,
}: {
  instagramAccountId: string;
  recipientId: string;
  recipientName: string | null;
  onSent: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<CampaignOption[] | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function toggle() {
    setStatus(null);
    if (open) return setOpen(false);
    setOpen(true);
    setCampaigns(null);
    try {
      const res = await fetch(
        `/api/automations?instagramAccountId=${encodeURIComponent(instagramAccountId)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!data.success) throw new Error();
      setCampaigns(
        (data.data as CampaignOption[]).filter((campaign) => campaign.isActive)
      );
    } catch {
      setOpen(false);
      setStatus({ ok: false, text: t("Failed to load campaigns") });
    }
  }

  async function send(campaign: CampaignOption) {
    if (sendingId) return;
    setSendingId(campaign.id);
    setStatus(null);
    try {
      const res = await fetch("/api/automations/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          automationId: campaign.id,
          recipientId,
          recipientName,
          requestId: crypto.randomUUID(),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setOpen(false);
        setStatus({ ok: true, text: t("Campaign sent.") });
        onSent();
      } else {
        setStatus({
          ok: false,
          text:
            data.code === "window_closed"
              ? t("Instagram only allows this within 24 hours of their last message. You can send it when they write again.")
              : data.code === "unconfirmed"
                ? t("Instagram did not confirm the send. Check the chat before trying again.")
                : (data.error ?? t("Failed to send message")),
        });
      }
    } catch {
      setStatus({
        ok: false,
        text: t("Instagram did not confirm the send. Check the chat before trying again."),
      });
    } finally {
      setSendingId(null);
    }
  }

  return (
    <div className="mb-2">
      {open && (
        <div className="mb-2 max-h-56 overflow-y-auto rounded-lg border border-border">
          {campaigns === null ? (
            <p className="p-3 text-sm text-muted">{t("Loading…")}</p>
          ) : campaigns.length === 0 ? (
            <p className="p-3 text-sm text-muted">
              {t("This account has no active campaigns.")}
            </p>
          ) : (
            campaigns.map((campaign) => (
              <div
                key={campaign.id}
                className="flex items-center gap-3 border-b border-border p-3 last:border-b-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {campaign.name}
                  </p>
                  <p className="truncate text-xs text-muted">{campaign.dmMessage}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void send(campaign)}
                  disabled={sendingId !== null}
                  aria-label={`${t("Send")}: ${campaign.name}`}
                  className="shrink-0 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {sendingId === campaign.id ? t("Sending…") : t("Send")}
                </button>
              </div>
            ))
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={sendingId !== null}
          aria-expanded={open}
          className="rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-surface-hover disabled:opacity-50"
        >
          {open ? t("Cancel") : t("Send campaign")}
        </button>
        {status && (
          <p
            role="status"
            className={`min-w-0 flex-1 text-xs ${status.ok ? "text-success" : "text-error"}`}
          >
            {status.text}
          </p>
        )}
      </div>
    </div>
  );
}
