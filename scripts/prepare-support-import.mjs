import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const dated = { created_at: date, updated_at: date.nullish() };
const flag = (fallback) => z.boolean().nullish().transform((value) => value ?? fallback);
const schema = z.object({
  contact_messages: z.array(z.object({
    id, user_id: id.nullish(), name: text, email: text, subject: text, message: text,
    status: z.enum(["UNREAD", "READ", "RESOLVED"]), ...dated,
  })).default([]),
  reports: z.array(z.object({
    id, user_id: id, type: text, subject: text, description: text,
    status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]), ...dated,
  })).default([]),
  user_agreements: z.array(z.object({
    id, user_id: id,
    agreement_type: z.enum(["terms_of_service", "privacy_policy", "aup", "dmca", "refunds", "cookies", "disclaimer"]),
    accepted_at: date, ip_address: text.nullish(), user_agent: text.nullish(),
  })).default([]),
  user_notification_preferences: z.array(z.object({
    id, user_id: id, notify_by_sms: flag(false), notify_on_subdomain_created: flag(true),
    notify_on_dns_created: flag(true), notify_on_dns_updated: flag(true), notify_on_subdomain_down: flag(true),
    notify_on_account_banned: flag(true), notify_on_plan_changed: flag(true), notify_on_report_status: flag(true),
    notify_on_api_key_created: flag(true), ...dated,
  })).default([]),
});

export function prepareSupportImport(input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error("Invalid support export fields: " + result.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const entries = Object.entries(result.data);
  for (const [table, rows] of entries) checkUnique(rows, (row) => row.id, `${table} IDs`);
  checkUnique(result.data.user_notification_preferences, (row) => row.user_id, "notification preference owners");
  return {
    counts: Object.fromEntries(entries.map(([table, rows]) => [table, rows.length])),
    statements: entries.flatMap(([table, rows]) => rows.map((row) =>
      insert(table, "created_at" in row ? { ...row, updated_at: row.updated_at ?? row.created_at } : row)
    )),
  };
}

await runImportCli(import.meta.url, prepareSupportImport);
