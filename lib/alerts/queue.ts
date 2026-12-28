import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/queue/client";

export const ALERT_QUEUE = "instagram-alerts";

export interface AlertJob {
  /** InstagramAccount.id, not Instagram's own id. */
  accountId: string;
  kind: "COMMENT" | "MESSAGE";
  /** Instagram's comment or message id. */
  externalId: string;
  senderId: string;
  senderName?: string;
  text: string;
  mediaId?: string;
  originalMediaId?: string;
}

let queue: Queue<AlertJob> | null = null;

/** Never throws: a lost notification must not fail a webhook or hold up a DM. */
export async function enqueueAlerts(jobs: AlertJob[]): Promise<void> {
  if (jobs.length === 0) return;
  try {
    queue ??= new Queue<AlertJob>(ALERT_QUEUE, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    });
    await queue.addBulk(jobs.map((data) => ({ name: "alert", data })));
  } catch (error) {
    console.error("[Alerts] Could not queue:", error);
  }
}
