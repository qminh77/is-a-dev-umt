import { z } from "zod";
import { checkUnique, insert, runImportCli, sqlLiteral } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const schema = z.object({
  uptime_monitors: z.array(z.object({
    id, user_id: id, subdomain_id: id, label: text, url: text,
    check_interval: z.number().int().min(1).max(1440), timeout: z.number().int().min(1).max(120),
    is_active: z.boolean(), last_status: z.enum(["UP", "DOWN", "UNKNOWN"]).nullish(),
    last_checked_at: date.nullish(), uptime_percentage: z.number().min(0).max(100),
    created_at: date, updated_at: date,
  })),
  uptime_checks: z.array(z.object({
    id, monitor_id: id, status: z.enum(["UP", "DOWN"]), status_code: z.number().int().nullish(),
    response_time_ms: z.number().int().nullish(), error_message: text.nullish(), checked_at: date,
  })),
});

export function prepareUptimeImport(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid uptime export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { uptime_monitors, uptime_checks } = parsed.data;
  checkUnique(uptime_monitors, (row) => row.id, "uptime monitor IDs");
  checkUnique(uptime_checks, (row) => row.id, "uptime check IDs");
  const monitorIds = new Set(uptime_monitors.map((row) => row.id));
  if (uptime_checks.some((row) => !monitorIds.has(row.monitor_id))) throw new Error("Uptime check refers to an absent monitor");
  return {
    counts: { uptime_monitors: uptime_monitors.length, uptime_checks: uptime_checks.length },
    statements: [
      ...uptime_monitors.map(({ user_id, subdomain_id, ...row }) =>
        `INSERT INTO uptime_monitors (subdomain_id, ${Object.keys(row).join(", ")})
         VALUES ((SELECT id FROM subdomains WHERE id = ${sqlLiteral(subdomain_id)} AND user_id = ${sqlLiteral(user_id)}),
         ${Object.values(row).map(sqlLiteral).join(", ")})`
      ),
      ...uptime_checks.map((row) => insert("uptime_checks", row)),
    ],
  };
}

await runImportCli(import.meta.url, prepareUptimeImport);
