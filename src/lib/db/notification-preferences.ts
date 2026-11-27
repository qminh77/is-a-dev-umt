import { z } from "zod";

export const notificationDefaults = {
  notify_by_sms: false,
  notify_on_subdomain_created: true,
  notify_on_dns_created: true,
  notify_on_dns_updated: true,
  notify_on_subdomain_down: true,
  notify_on_account_banned: true,
  notify_on_plan_changed: true,
  notify_on_report_status: true,
  notify_on_api_key_created: true,
};

type Preference = keyof typeof notificationDefaults;
type NotificationPreferences = Record<Preference, boolean>;
type PreferenceRow = { id: string; user_id: string; created_at: string; updated_at: string } & Record<Preference, 0 | 1>;
const keys = Object.keys(notificationDefaults) as Preference[];

export const notificationPatch = z.object({
  notify_by_sms: z.boolean().optional(),
  notify_on_subdomain_created: z.boolean().optional(),
  notify_on_dns_created: z.boolean().optional(),
  notify_on_dns_updated: z.boolean().optional(),
  notify_on_subdomain_down: z.boolean().optional(),
  notify_on_account_banned: z.boolean().optional(),
  notify_on_plan_changed: z.boolean().optional(),
  notify_on_report_status: z.boolean().optional(),
  notify_on_api_key_created: z.boolean().optional(),
}).refine((updates) => Object.keys(updates).length > 0);

function serialize(row: PreferenceRow) {
  const preferences = Object.fromEntries(keys.map((key) => [key, Boolean(row[key])])) as NotificationPreferences;
  return { ...row, ...preferences };
}

function readPreferences(db: D1Database, userId: string) {
  return db.prepare("SELECT * FROM user_notification_preferences WHERE user_id = ?")
    .bind(userId).first<PreferenceRow>();
}

export async function getNotificationPreferences(db: D1Database, userId: string, initialize = false) {
  let row = await readPreferences(db, userId);
  if (!row && initialize) {
    row = await db.prepare(`
      INSERT INTO user_notification_preferences (id, user_id) VALUES (?, ?)
      ON CONFLICT (user_id) DO NOTHING RETURNING *
    `).bind(crypto.randomUUID(), userId).first<PreferenceRow>() ?? await readPreferences(db, userId);
  }
  return row ? serialize(row) : { ...notificationDefaults };
}

export async function setNotificationPreferences(db: D1Database, userId: string, updates: Partial<NotificationPreferences>) {
  const columns = keys.filter((key) => updates[key] !== undefined);
  if (columns.length === 0) return null;
  const values = columns.map((key) => Number(updates[key]));
  const row = await db.prepare(`
    INSERT INTO user_notification_preferences (id, user_id, ${columns.join(", ")})
    VALUES (?, ?, ${columns.map(() => "?").join(", ")})
    ON CONFLICT (user_id) DO UPDATE SET
      ${columns.map((column) => `${column} = excluded.${column}`).join(", ")},
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    RETURNING *
  `).bind(crypto.randomUUID(), userId, ...values).first<PreferenceRow>();
  return row ? serialize(row) : null;
}
