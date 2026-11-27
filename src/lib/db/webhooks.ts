import type { WebhookDelivery, WebhookEvent, WebhookRow } from "../webhook-events.ts";

type StoredWebhook = Omit<WebhookRow, "events" | "is_active"> & {
  is_active: number; revision: number; updated_at: string; subscribed: string;
};
export type WebhookChanges = {
  url?: string; events?: WebhookEvent[]; secret?: string | null; is_active?: boolean; max_retries?: number;
};
export type Destination = { id: string; user_id: string; url: string; secret: string | null; max_retries: number; revision: number };

const subscriptionSql = "(SELECT json_group_array(event) FROM webhook_events WHERE webhook_id = w.id) AS subscribed";

export class WebhookError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function serialize({ subscribed, is_active, revision: _revision, ...row }: StoredWebhook, includeSecret: boolean) {
  void _revision;
  return { ...row, secret: includeSecret ? row.secret : null,
    is_active: Boolean(is_active), events: JSON.parse(subscribed) as WebhookEvent[] };
}

export async function listWebhooks(db: D1Database, userId: string, includeSecret: boolean) {
  const { results } = await db.prepare(`
    SELECT w.*, ${subscriptionSql} FROM webhooks w WHERE user_id = ? ORDER BY created_at DESC, id
  `).bind(userId).all<StoredWebhook>();
  return results.map((row) => serialize(row, includeSecret));
}

export async function getWebhook(db: D1Database, id: string, userId: string, includeSecret: boolean) {
  const row = await db.prepare(`
    SELECT w.*, ${subscriptionSql} FROM webhooks w WHERE id = ? AND user_id = ?
  `).bind(id, userId).first<StoredWebhook>();
  return row ? serialize(row, includeSecret) : null;
}

export function getWebhookDestination(db: D1Database, id: string, userId: string) {
  return db.prepare("SELECT id, user_id, url, secret, max_retries, revision FROM webhooks WHERE id = ? AND user_id = ?")
    .bind(id, userId).first<Destination>();
}

export async function createWebhook(db: D1Database, userId: string,
  input: { url: string; events: WebhookEvent[]; secret?: string | null; max_retries?: number }, limit: number) {
  const id = crypto.randomUUID();
  const [result] = await db.batch([
    db.prepare(`
      INSERT INTO webhooks(id, user_id, url, secret, max_retries)
      SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM webhooks WHERE user_id = ?) < ?
      RETURNING id
    `).bind(id, userId, input.url, input.secret ?? null, input.max_retries ?? 3, userId, limit),
    db.prepare(`
      INSERT INTO webhook_events(webhook_id, event)
      SELECT w.id, event.value FROM webhooks w CROSS JOIN json_each(?) event WHERE w.id = ? AND w.user_id = ?
    `).bind(JSON.stringify(input.events), id, userId),
  ]);
  return result.results.length ? getWebhook(db, id, userId, true) : null;
}

export async function updateWebhook(db: D1Database, id: string, userId: string, fields: WebhookChanges) {
  const { url, events, secret, is_active, max_retries } = fields;
  const updates = [db.prepare(`
    UPDATE webhooks SET url = coalesce(?, url), secret = CASE WHEN ? THEN ? ELSE secret END,
      is_active = coalesce(?, is_active), max_retries = coalesce(?, max_retries),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), revision = revision + 1
    WHERE id = ? AND user_id = ? RETURNING id
  `).bind(url ?? null, Number(secret !== undefined), secret ?? null,
    is_active === undefined ? null : Number(is_active), max_retries ?? null, id, userId)];
  if (events) {
    updates.push(
      db.prepare("DELETE FROM webhook_events WHERE webhook_id IN (SELECT id FROM webhooks WHERE id = ? AND user_id = ?)")
        .bind(id, userId),
      db.prepare(`
        INSERT INTO webhook_events(webhook_id, event)
        SELECT w.id, event.value FROM webhooks w CROSS JOIN json_each(?) event WHERE w.id = ? AND w.user_id = ?
      `).bind(JSON.stringify(events), id, userId),
    );
  }
  const [updated] = await db.batch(updates);
  return updated.results.length ? getWebhook(db, id, userId, true) : null;
}

export async function deleteWebhook(db: D1Database, id: string, userId: string) {
  return Boolean(await db.prepare("DELETE FROM webhooks WHERE id = ? AND user_id = ? RETURNING id")
    .bind(id, userId).first());
}

export async function listDeliveries(db: D1Database, userId: string, limit: number, id?: string) {
  const extra = id === undefined ? "" : "AND w.id = ?";
  const values = id === undefined ? [userId, limit] : [userId, id, limit];
  const { results } = await db.prepare(`
    SELECT d.* FROM webhooks w JOIN webhook_deliveries d ON w.id = d.webhook_id
    WHERE w.user_id = ? ${extra} ORDER BY d.created_at DESC, d.id LIMIT ?
  `).bind(...values).all<Omit<WebhookDelivery, "ok"> & { ok: number }>();
  return results.map((row) => ({ ...row, ok: Boolean(row.ok) }));
}
