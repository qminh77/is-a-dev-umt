import { z } from "zod";

export const contactStatus = z.enum(["UNREAD", "READ", "RESOLVED"]);
export const reportStatus = z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]);
export const reportPriority = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export const supportPage = z.coerce.number().int().min(1).max(10000).default(1);
export const supportEmail = z.email().max(254);

export function createContact(db: D1Database, fields: {
  name: string; email: string; subject: string; message: string; userId?: string | null;
}) {
  const id = crypto.randomUUID();
  return db.prepare(`
    INSERT INTO contact_messages(id, user_id, name, email, subject, message)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING id
  `).bind(id, fields.userId ?? null, fields.name, fields.email, fields.subject, fields.message).first<{ id: string }>();
}

export async function listContactMessages(db: D1Database, page: number, status?: z.infer<typeof contactStatus>) {
  const filter = status === undefined ? [] : [status];
  const { results } = await db.prepare(`
    SELECT m.*, u.name AS sender_name, u.email AS sender_email
    FROM contact_messages m LEFT JOIN users u ON u.id = m.user_id
    ${status === undefined ? "" : "WHERE m.status = ?"}
    ORDER BY m.created_at DESC, m.id LIMIT 1000 OFFSET ?
  `).bind(...filter, (page - 1) * 1000).all<Record<string, unknown>>();
  return results.map(({ sender_name, sender_email, ...row }) => ({
    ...row, user: sender_email ? { name: sender_name, email: sender_email } : null,
  }));
}

export function setContactStatus(db: D1Database, id: string, status: z.infer<typeof contactStatus>) {
  return db.prepare(`
    UPDATE contact_messages SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? RETURNING *
  `).bind(status, id).first();
}

export function createReport(db: D1Database, userId: string, fields: { type: string; subject: string; description: string }) {
  return db.prepare(`
    INSERT INTO reports (id, user_id, type, subject, description) VALUES (?, ?, ?, ?, ?) RETURNING id, type
  `).bind(crypto.randomUUID(), userId, fields.type, fields.subject, fields.description).first<{ id: string; type: string }>();
}

export async function listReports(db: D1Database, page: number, status?: z.infer<typeof reportStatus>, userId?: string) {
  const constraints = [];
  if (userId !== undefined) constraints.push("r.user_id = ?");
  if (status !== undefined) constraints.push("r.status = ?");
  const where = constraints.length ? `WHERE ${constraints.join(" AND ")}` : "";
  const values = [userId, status].filter((value) => value !== undefined);
  const { results } = await db.prepare(`
    SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
    FROM reports r JOIN users u ON u.id = r.user_id ${where}
    ORDER BY r.created_at DESC, r.id LIMIT 1000 OFFSET ?
  `).bind(...values, (page - 1) * 1000).all<Record<string, unknown>>();
  return results.map(({ reporter_name, reporter_email, ...row }) => ({
    ...row, ...(userId === undefined ? { user: { name: reporter_name, email: reporter_email } } : {}),
  }));
}

export function updateReport(db: D1Database, id: string,
  fields: { status?: z.infer<typeof reportStatus>; priority?: z.infer<typeof reportPriority> }) {
  return db.prepare(`
    UPDATE reports SET status = coalesce(?, status), priority = coalesce(?, priority),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? RETURNING *
  `).bind(fields.status ?? null, fields.priority ?? null, id).first<{ user_id: string }>();
}
