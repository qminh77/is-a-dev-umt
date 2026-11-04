import "server-only";
import { DataWorkerError, getDataWorker } from "./db/data-worker-client";
import { MonitorError, runMonitorCheck } from "./db/uptime";
import { getWebhookDestination, WebhookError } from "./db/webhooks";
import { testWebhook } from "./webhook-dispatch";

export async function checkHostedMonitor(db: D1Database, userId: string, id: string) {
  const worker = getDataWorker();
  if (!worker) return runMonitorCheck(db, userId, id);
  try {
    return await worker.json<Awaited<ReturnType<typeof runMonitorCheck>>>("/uptime/check", { userId, id });
  } catch (error) {
    if (error instanceof DataWorkerError) throw new MonitorError(error.status, error.message);
    throw error;
  }
}

export async function testHostedWebhook(db: D1Database, userId: string, id: string,
  options: Parameters<typeof testWebhook>[2]) {
  const worker = getDataWorker();
  if (!worker) {
    const endpoint = await getWebhookDestination(db, id, userId);
    if (!endpoint) throw new WebhookError(404, "Webhook not found");
    return testWebhook(db, endpoint, options);
  }
  try {
    return await worker.json<Awaited<ReturnType<typeof testWebhook>>>("/webhook/test", { userId, id });
  } catch (error) {
    if (error instanceof DataWorkerError) throw new WebhookError(error.status, error.message);
    throw error;
  }
}
