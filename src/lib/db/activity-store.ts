import "server-only";
import { and, count, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { getDatabase } from ".";
import { users } from "./users";

const activity = sqliteTable("activities", {
  id: text("id").notNull().primaryKey(),
  type: text("type").notNull(),
  description: text("description").notNull(),
  user_id: text("user_id"),
  subdomain_id: text("subdomain_id"),
  ip: text("ip"),
  user_agent: text("user_agent"),
  metadata: text("metadata", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  created_at: text("created_at").notNull(),
});

type ActivityFilter = { userId?: string; types?: string[]; search?: string };

function activityFilter(options: ActivityFilter) {
  return and(
    options.userId ? eq(activity.user_id, options.userId) : undefined,
    options.types?.length ? inArray(activity.type, options.types) : undefined,
    options.search ? sql`instr(lower(${activity.description}), lower(${options.search})) > 0` : undefined,
  );
}

export function activityPage(search: URLSearchParams) {
  const page = Number(search.get("page") ?? "1");
  const limit = Number(search.get("limit") ?? "20");
  return {
    page: Number.isSafeInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    limit: Number.isSafeInteger(limit) && limit >= 1 ? Math.min(limit, 100) : 20,
  };
}

export function activityRows(userId: string, page: number, limit: number) {
  return getDatabase().select().from(activity).where(eq(activity.user_id, userId))
    .orderBy(desc(activity.created_at), activity.id).limit(limit).offset((page - 1) * limit);
}

export function adminActivityRows(options: ActivityFilter, page: number, limit: number) {
  return getDatabase().select({
    ...getTableColumns(activity),
    user: { name: users.name, email: users.email },
  }).from(activity).leftJoin(users, eq(activity.user_id, users.id))
    .where(activityFilter(options)).orderBy(desc(activity.created_at), activity.id)
    .limit(limit).offset((page - 1) * limit);
}

export async function countActivities(options: ActivityFilter) {
  const [row] = await getDatabase().select({ count: count() }).from(activity).where(activityFilter(options));
  return row.count;
}
