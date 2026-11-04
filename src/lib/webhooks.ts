import "server-only";
import { after } from "next/server";
import { getD1 } from "./db";
import { getDataWorker } from "./db/data-worker-client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { dispatchWebhooks, enqueueWebhooks } from "./webhook-dispatch";
import type { WebhookEvent } from "./webhook-events";

export function webhookOptions() {
  return { allowedHosts: process.env.WEBHOOK_ALLOWED_HOSTS, appUrl: process.env.APP_URL };
}

export async function deliverWebhooks(userId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const db = getD1();
  if (!await enqueueWebhooks(db, userId, event, data)) return;
  const worker = getDataWorker();
  const dispatch = async () => {
    try {
      if (worker) await worker.json("/webhook/dispatch", { userId });
      else await dispatchWebhooks(db, webhookOptions(), userId);
    } catch (error) {
      console.error("Webhook dispatch needs retry", error instanceof Error ? error.name : "unknown");
    }
  };
  if (worker) after(dispatch);
  else getCloudflareContext().ctx.waitUntil(dispatch());
}
