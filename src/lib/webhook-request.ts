import { NextResponse } from "next/server";
import { z } from "zod";
import { WebhookError } from "./db/webhooks";
import { ALL_WEBHOOK_EVENTS } from "./webhook-events";

const fields = {
  url: z.string().trim().min(1).max(2048),
  events: z.array(z.enum(ALL_WEBHOOK_EVENTS)).min(1).max(ALL_WEBHOOK_EVENTS.length).transform((events) => [...new Set(events)]),
  secret: z.string().max(1024).nullable().transform((value) => value || null),
  max_retries: z.number().int().min(0).max(10),
};

export const newWebhook = z.object({
  ...fields, secret: fields.secret.optional(), max_retries: fields.max_retries.optional(),
});

export const webhookPatch = z.object({
  url: fields.url.optional(), events: fields.events.optional(), secret: fields.secret.optional(),
  max_retries: fields.max_retries.optional(), is_active: z.boolean().optional(),
  active: z.boolean().optional(), regen_secret: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);

export function hookError(error: unknown) {
  if (error instanceof WebhookError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error("Webhook operation failed", error instanceof Error ? error.name : "unknown");
  return NextResponse.json({ error: "Webhook service is temporarily unavailable" }, { status: 503 });
}
