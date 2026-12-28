import { generateVAPIDKeys, sendNotification } from "web-push";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";

const KEY_ID = "default";

export interface PushPayload {
  title: string;
  body: string;
  /** Path to open on tap. */
  url: string;
  /** A newer notification with the same tag replaces the older one. */
  tag: string;
}

/**
 * Keys are created on first use rather than read from the environment, so
 * notifications work without anyone generating and pasting a key pair.
 */
export async function getPushKeys() {
  let row = await prisma.pushKey.findUnique({ where: { id: KEY_ID } });
  if (!row) {
    const keys = generateVAPIDKeys();
    // Another request may be doing the same: only the first pair is kept.
    await prisma.pushKey.createMany({
      data: {
        id: KEY_ID,
        publicKey: keys.publicKey,
        privateKey: encryptToken(keys.privateKey),
      },
      skipDuplicates: true,
    });
    row = await prisma.pushKey.findUniqueOrThrow({ where: { id: KEY_ID } });
  }
  return { publicKey: row.publicKey, encryptedPrivateKey: row.privateKey };
}

const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "push.apple.com",
  "push.services.mozilla.com",
  "notify.windows.com",
];

/**
 * The browser tells us which address to send to, so only the browser vendors'
 * push services are accepted. Otherwise this would be a way to make the server
 * call any address, internal ones included.
 */
export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      PUSH_HOSTS.some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
      )
    );
  } catch {
    return false;
  }
}

/** Returns whether it was accepted. Forgets devices that unsubscribed. */
export async function sendPush(
  subscription: { id: string; endpoint: string; p256dh: string; auth: string },
  payload: PushPayload
): Promise<boolean> {
  const { publicKey, encryptedPrivateKey } = await getPushKeys();
  const baseUrl = getBaseUrl();
  try {
    await sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
      {
        vapidDetails: {
          // Push services want a contact address, and Apple rejects localhost.
          subject: baseUrl.startsWith("https://")
            ? baseUrl
            : "https://github.com/diwenne/openreply",
          publicKey,
          privateKey: decryptToken(encryptedPrivateKey),
        },
        // A phone that was off all day should not wake up to stale alerts.
        TTL: 12 * 60 * 60,
        urgency: "high",
        timeout: 10_000,
      }
    );
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      await prisma.pushSubscription.deleteMany({
        where: { id: subscription.id },
      });
    } else {
      console.error("[Alerts] Push rejected:", status ?? error);
    }
    return false;
  }
}
