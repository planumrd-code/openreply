"use client";

import { useState, useSyncExternalStore } from "react";
import {
  browserSupportsWebAuthn,
  startAuthentication,
} from "@simplewebauthn/browser";
import { postJson, registerPasskey } from "@/lib/login/client";
import { useI18n } from "@/lib/i18n/provider";

type Step = "email" | "code" | "offer";
const noSubscription = () => () => {};

export function LoginForm({ callbackPath }: { callbackPath: string }) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // False while rendering on the server, so the button only appears where it
  // can work.
  const canUsePasskey = useSyncExternalStore(
    noSubscription,
    browserSupportsWebAuthn,
    () => false
  );

  // A full page load, so every layout reads the new session cookie.
  const enter = () => window.location.assign(callbackPath);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch {
      setError(t("Something went wrong. Check your connection and try again."));
    }
    setBusy(false);
  }

  const signInWithPasskey = () =>
    run(async () => {
      const options = await postJson("/api/login/passkey/options");
      let credential;
      try {
        credential = await startAuthentication(
          options.data as Parameters<typeof startAuthentication>[0]
        );
      } catch {
        setError(
          t("Fingerprint or Face ID was not used. If this device has none saved yet, sign in with your email first.")
        );
        return;
      }
      const result = await postJson("/api/login/passkey/verify", credential);
      if (result.success) enter();
      else setError(t("That fingerprint or Face ID is not linked to an account here. Sign in with your email."));
    });

  const sendCode = () =>
    run(async () => {
      const result = await postJson("/api/login/code", { email });
      if (result.success) {
        if (step === "code") setNotice(t("We sent you a new code."));
        setCode("");
        setStep("code");
      } else if (result.error === "rate_limited") {
        setError(t("Too many codes requested. Wait a moment and try again."));
      } else if (result.error === "invalid_email") {
        setError(t("Enter a valid email address."));
      } else {
        setError(t("We could not send the code. Try again in a moment."));
      }
    });

  const checkCode = (value: string) =>
    run(async () => {
      const result = await postJson("/api/login/code/verify", { code: value });
      if (result.success) {
        if (canUsePasskey && !result.hasPasskey) setStep("offer");
        else enter();
        return;
      }
      setCode("");
      setError(
        result.error === "expired"
          ? t("This code has expired. Ask for a new one.")
          : t("That code is not correct. Check it and try again.")
      );
    });

  const activatePasskey = () =>
    run(async () => {
      const result = await registerPasskey();
      if (result === "added" || result === "exists") enter();
      else if (result === "failed") setError(t("Could not turn it on. You can try again later in Settings."));
    });

  const messages = (
    <>
      {error && (
        <p role="alert" className="body-6 auth-message auth-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="body-6 auth-message">
          {notice}
        </p>
      )}
    </>
  );

  if (step === "offer") {
    return (
      <div>
        <h2 className="title-2">{t("Sign in faster next time")}</h2>
        <p className="body-6 muted">
          {t("Use this device’s fingerprint or Face ID instead of a code. Your fingerprint and face never leave the device.")}
        </p>
        <button type="button" disabled={busy} onClick={activatePasskey} className="btn btn-primary button-md">
          {t("Turn on fingerprint or Face ID")}
        </button>
        <button type="button" disabled={busy} onClick={enter} className="btn button-md">
          {t("Not now")}
        </button>
        {messages}
      </div>
    );
  }

  if (step === "code") {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void checkCode(code);
        }}
      >
        <p className="body-6 muted auth-sent">
          {t("If {email} has access, a 6-digit code is on its way.", { email })}
        </p>
        <div className="field">
          <label htmlFor="code">{t("Sign-in code")}</label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) => {
              const value = event.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(value);
              if (value.length === 6 && !busy) void checkCode(value);
            }}
            className="input auth-code"
          />
        </div>
        <button type="submit" disabled={busy || code.length !== 6} className="btn btn-primary button-md">
          {t("Sign in")}
        </button>
        {messages}
        <div className="auth-links body-6">
          <button type="button" disabled={busy} onClick={() => void sendCode()}>
            {t("Send another code")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setStep("email");
              setError(null);
              setNotice(null);
            }}
          >
            {t("Use another email")}
          </button>
        </div>
      </form>
    );
  }

  return (
    <>
      {canUsePasskey && (
        <>
          <button type="button" disabled={busy} onClick={signInWithPasskey} className="btn btn-primary button-md auth-passkey">
            {t("Sign in with fingerprint or Face ID")}
          </button>
          <p className="auth-or caption-5 muted">{t("or with your email")}</p>
        </>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void sendCode();
        }}
      >
        <div className="field">
          <label htmlFor="email">{t("Email")}</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="input"
          />
        </div>
        <button type="submit" disabled={busy} className={`btn button-md ${canUsePasskey ? "" : "btn-primary"}`}>
          {t("Email me a code")}
        </button>
      </form>
      {messages}
    </>
  );
}
