import { Worker } from "bullmq";
import { getRedisConnection } from "@/lib/queue/client";
import { deliverAlert } from "@/lib/alerts/deliver";
import { ALERT_QUEUE, type AlertJob } from "@/lib/alerts/queue";

export function createAlertWorker(): Worker<AlertJob> {
  const worker = new Worker<AlertJob>(
    ALERT_QUEUE,
    (job) => deliverAlert(job.data),
    { connection: getRedisConnection(), concurrency: 3 }
  );
  worker.on("failed", (job, error) =>
    console.error(`[Alerts] Job ${job?.id} failed:`, error.message)
  );
  worker.on("error", (error) =>
    console.error("[Alerts] Worker error:", error.message)
  );
  return worker;
}
