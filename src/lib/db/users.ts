import "server-only";
import { count, desc, eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { getDatabase } from ".";

export const users = sqliteTable("users", {
  id: text("id").notNull().primaryKey(),
  email: text("email").notNull(),
  name: text("name"),
  image: text("image"),
  phone: text("phone"),
  password: text("password"),
  role: text("role", { enum: ["USER", "ADMIN", "SUPER_ADMIN"] }).notNull(),
  plan: text("plan").notNull(),
  is_banned: integer("is_banned", { mode: "boolean" }).notNull(),
  is_active: integer("is_active", { mode: "boolean" }).notNull(),
  email_verified: text("email_verified"),
  pending_email: text("pending_email"),
  requires_email_verification: integer("requires_email_verification", { mode: "boolean" }).notNull(),
  session_version: integer("session_version").notNull(),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
});

const profileColumns = {
  id: users.id, name: users.name, email: users.email, image: users.image, phone: users.phone,
  role: users.role, plan: users.plan, is_banned: users.is_banned, is_active: users.is_active,
  email_verified: users.email_verified, requires_email_verification: users.requires_email_verification,
  session_version: users.session_version, created_at: users.created_at, updated_at: users.updated_at,
};

export function getUserById(id: string) {
  return getDatabase().select(profileColumns).from(users).where(eq(users.id, id)).get();
}

export function getUserByEmail(email: string) {
  return getDatabase().select(profileColumns).from(users).where(eq(users.email, email.trim())).get();
}

export function getPasswordAccount(email: string) {
  return getDatabase()
    .select({ ...profileColumns, password: users.password })
    .from(users).where(eq(users.email, email.trim())).get();
}

export async function countUsers(bannedOnly = false) {
  const [result] = await getDatabase().select({ count: count() }).from(users)
    .where(bannedOnly ? eq(users.is_banned, true) : undefined);
  return result;
}

export function listRecentUsers(limit: number) {
  return getDatabase().select(profileColumns).from(users)
    .orderBy(desc(users.created_at), users.id).limit(limit);
}
