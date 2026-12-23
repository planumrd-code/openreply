import { startRegistration } from "@simplewebauthn/browser";

/** A readable default so the list in Settings tells devices apart. */
function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Passkey";
}

export async function postJson(url: string, body?: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return (await response.json()) as {
    success: boolean;
    error?: string;
    data?: unknown;
    hasPasskey?: boolean;
  };
}

export type RegisterResult = "added" | "exists" | "cancelled" | "failed";

/** Asks this device for a fingerprint / Face ID and saves it on the account. */
export async function registerPasskey(): Promise<RegisterResult> {
  try {
    const options = await postJson("/api/passkeys/options");
    if (!options.success) return "failed";
    const credential = await startRegistration(
      options.data as Parameters<typeof startRegistration>[0]
    );
    const saved = await postJson("/api/passkeys", {
      name: deviceName(),
      credential,
    });
    return saved.success ? "added" : "failed";
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "InvalidStateError") return "exists";
    if (name === "NotAllowedError" || name === "AbortError") return "cancelled";
    return "failed";
  }
}
