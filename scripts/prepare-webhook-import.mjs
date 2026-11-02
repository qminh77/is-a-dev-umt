import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const retries = z.number().int().min(0).max(10);
const status = z.number().int().min(0).max(599);
const schema = z.object({
  webhooks: z.array(z.object({
    id, user_id: id, url: text.min(1), secret: text.nullish(), events: z.array(text.min(1)).nullish(),
    is_active: z.boolean().nullish(), max_retries: retries.default(3), last_sent_at: date.nullish(),
    last_status: status.nullish(), created_at: date, updated_at: date.nullish(),
  })),
  webhook_deliveries: z.array(z.object({
    id, webhook_id: id, event: text.min(1), url: text, status, ok: z.boolean(),
    request_body: text, response_body: text, duration_ms: z.number().int().nonnegative(),
    attempt: z.number().int().positive(), max_retries: retries, created_at: date,
  })).default([]),
});

export function prepareWebhookImport(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid webhook export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { webhooks, webhook_deliveries } = parsed.data;
  checkUnique(webhooks, (row) => row.id, "webhook IDs");
  checkUnique(webhook_deliveries, (row) => row.id, "webhook delivery IDs");
  const hookIds = new Set(webhooks.map((row) => row.id));
  if (webhook_deliveries.some((row) => !hookIds.has(row.webhook_id))) throw new Error("A delivery refers to an absent webhook");
  const events = webhooks.flatMap(({ id, events }) => [...new Set(events ?? [])].map((event) => ({ webhook_id: id, event })));
  return {
    counts: { webhooks: webhooks.length, webhook_events: events.length, webhook_deliveries: webhook_deliveries.length },
    statements: [
      ...webhooks.map(({ events: _events, updated_at, is_active, ...row }) => {
        void _events;
        return insert("webhooks", { ...row, updated_at: updated_at ?? row.created_at, is_active: is_active ?? true });
      }),
      ...events.map((row) => insert("webhook_events", row)),
      ...webhook_deliveries.map((row) => insert("webhook_deliveries", row)),
    ],
  };
}

await runImportCli(import.meta.url, prepareWebhookImport);
