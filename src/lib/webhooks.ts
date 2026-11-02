import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { dispatchWebhooks, enqueueWebhooks } from "./webhook-dispatch";
import type { WebhookEvent } from "./webhook-events";

export function webhookOptions() {
  return { allowedHosts: process.env.WEBHOOK_ALLOWED_HOSTS, appUrl: process.env.APP_URL };
}

export async function deliverWebhooks(userId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const { env, ctx } = getCloudflareContext();
  if (!await enqueueWebhooks(env.DB, userId, event, data)) return;
  ctx.waitUntil(dispatchWebhooks(env.DB, webhookOptions(), userId).catch((error: unknown) => {
    console.error("Webhook dispatch needs retry", error instanceof Error ? error.name : "unknown");
  }));
}
