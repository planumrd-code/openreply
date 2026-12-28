"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/provider";

type Level = "ALL" | "CAMPAIGN" | "MESSAGES";
type State = "loading" | "install" | "unsupported" | "blocked" | "off" | "on";

async function call(url: string, method: string, body: unknown) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as { success: boolean; data?: unknown };
}

const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  // iPadOS introduces itself as a Mac.
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

async function readDevice(): Promise<{ state: State; level?: Level }> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    // On iPhone these only exist once the panel is on the home screen.
    return { state: isAppleMobile() ? "install" : "unsupported" };
  }
  if (Notification.permission === "denied") return { state: "blocked" };
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription || Notification.permission !== "granted") return { state: "off" };
  const saved = await call("/api/push/status", "POST", { endpoint: subscription.endpoint });
  const level = (saved.data as { level: Level } | null | undefined)?.level;
  return level ? { state: "on", level } : { state: "off" };
}

function decodeKey(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

export function NotificationSettings() {
  const { t } = useI18n();
  const [state, setState] = useState<State>("loading");
  const [level, setLevel] = useState<Level>("ALL");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    readDevice()
      .then((device) => {
        setState(device.state);
        if (device.level) setLevel(device.level);
      })
      .catch(() => setState("off"));
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch {
      setMessage(t("Something went wrong. Check your connection and try again."));
    }
    setBusy(false);
  }

  async function currentSubscription() {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return registration?.pushManager.getSubscription();
  }

  const turnOn = () =>
    run(async () => {
      // Ask first: iPhone only shows the question straight after a tap.
      const permission = await Notification.requestPermission();
      if (permission === "denied") return setState("blocked");
      if (permission !== "granted") return;

      const [keys] = await Promise.all([
        fetch("/api/push").then((response) => response.json()),
        navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }),
      ]);
      const registration = await navigator.serviceWorker.ready;
      // A leftover subscription may belong to another key, which never delivers.
      await (await registration.pushManager.getSubscription())?.unsubscribe();
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeKey(keys.data.publicKey),
      });
      const saved = await call("/api/push", "POST", { level, subscription });
      if (!saved.success) throw new Error("not saved");
      setState("on");
      setMessage(t("Notifications are on for this device."));
    });

  const changeLevel = (next: Level) =>
    run(async () => {
      if (state === "on") {
        const subscription = await currentSubscription();
        const saved = await call("/api/push", "POST", { level: next, subscription });
        if (!saved.success) throw new Error("not saved");
      }
      setLevel(next);
    });

  const test = () =>
    run(async () => {
      const subscription = await currentSubscription();
      const sent = await call("/api/push/test", "POST", { endpoint: subscription?.endpoint });
      setMessage(
        sent.success
          ? t("Sent. It should appear in a few seconds.")
          : t("The notification could not be sent. Turn notifications off and on again.")
      );
    });

  const turnOff = () =>
    run(async () => {
      const subscription = await currentSubscription();
      if (subscription) {
        await call("/api/push", "DELETE", { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      setState("off");
    });

  const levels: { value: Level; label: string }[] = [
    { value: "ALL", label: t("All comments and messages") },
    { value: "CAMPAIGN", label: t("Only comments that trigger a campaign, and all messages") },
    { value: "MESSAGES", label: t("Only messages") },
  ];
  const help = {
    install: t("On iPhone, first add OpenReply to your home screen: in Safari tap Share, then Add to Home Screen. Open it from the new icon and come back here."),
    unsupported: t("This browser does not support notifications."),
    blocked: t("Notifications are blocked. Allow them for OpenReply in your device or browser settings, then come back here."),
  };

  return (
    <section className="panel rounded p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold">{t("Phone notifications")}</h2>
        <p className="mt-2 text-sm text-muted">
          {t("Get a notification on this device when someone comments or writes to you, and tap it to reply.")}
        </p>
      </div>
      {(state === "install" || state === "unsupported" || state === "blocked") && (
        <p className="text-sm text-foreground">{help[state]}</p>
      )}
      {(state === "off" || state === "on") && (
        <>
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="mb-2 text-sm font-medium text-foreground">{t("Notify me about")}</legend>
            {levels.map((option) => (
              <label key={option.value} className="flex items-start gap-3 py-1 text-sm text-foreground">
                <input
                  type="radio"
                  name="alert-level"
                  className="mt-1"
                  checked={level === option.value}
                  onChange={() => void changeLevel(option.value)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-3">
            {state === "off" ? (
              <button type="button" disabled={busy} onClick={() => void turnOn()} className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50">
                {t("Turn on notifications")}
              </button>
            ) : (
              <>
                <button type="button" disabled={busy} onClick={() => void test()} className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50">
                  {t("Send a test")}
                </button>
                <button type="button" disabled={busy} onClick={() => void turnOff()} className="rounded border border-border px-4 py-2 text-sm font-medium text-muted transition-colors hover:text-foreground disabled:opacity-50">
                  {t("Turn off")}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {message && <p role="status" className="text-sm text-muted">{message}</p>}
    </section>
  );
}
