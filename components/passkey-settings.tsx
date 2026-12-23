"use client";

import { useEffect, useState } from "react";
import { registerPasskey } from "@/lib/login/client";
import { useI18n } from "@/lib/i18n/provider";

interface PasskeyItem {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

async function fetchPasskeys(): Promise<PasskeyItem[]> {
  const payload = await fetch("/api/passkeys").then((res) => res.json());
  return payload.success ? payload.data : [];
}

export function PasskeySettings() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<PasskeyItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchPasskeys().then(setItems).catch(() => {});
  }, []);

  async function add() {
    setBusy(true);
    setMessage(null);
    const result = await registerPasskey();
    if (result === "added") setItems(await fetchPasskeys());
    if (result === "exists") setMessage(t("This device is already added."));
    if (result === "failed") setMessage(t("Could not add this device. Try again."));
    setBusy(false);
  }

  async function remove(id: string) {
    if (!confirm(t("Remove this device? You can still sign in with an email code."))) return;
    setBusy(true);
    await fetch("/api/passkeys", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    setItems(await fetchPasskeys());
    setBusy(false);
  }

  const date = (value: string) => new Date(value).toLocaleDateString(locale);

  return (
    <section className="panel rounded p-4 sm:p-6 space-y-3">
      <h2 className="text-base font-semibold">{t("Fingerprint and Face ID")}</h2>
      <p className="text-sm text-muted">
        {t("Add each device you sign in from. Your fingerprint and face never leave the device.")}
      </p>
      {items.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-3 rounded border border-border bg-surface/70 p-4">
          <div>
            <p className="text-sm font-medium text-foreground">{item.name}</p>
            <p className="mt-0.5 text-xs text-muted">
              {t("Added {date}", { date: date(item.createdAt) })}
              {item.lastUsedAt && <> · {t("Last used {date}", { date: date(item.lastUsedAt) })}</>}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void remove(item.id)}
            disabled={busy}
            className="rounded border border-error/20 px-4 py-2 text-sm font-medium text-error transition-colors hover:bg-error/10 disabled:opacity-50"
          >
            {t("Remove")}
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => void add()}
        disabled={busy}
        className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
      >
        {t("Add this device")}
      </button>
      {message && <p role="status" className="text-sm text-muted">{message}</p>}
    </section>
  );
}
