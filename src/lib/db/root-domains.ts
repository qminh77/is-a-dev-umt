import "server-only";
import { count, eq, sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { getDatabase } from ".";

export const rootDomains = sqliteTable("root_domains", {
  id: text("id").primaryKey(),
  domain: text("domain").notNull(),
  zoneId: text("zone_id").notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
});

export function listRootDomains(activeOnly = false) {
  return getDatabase().select().from(rootDomains)
    .where(activeOnly ? eq(rootDomains.isActive, true) : undefined)
    .orderBy(rootDomains.sortOrder, rootDomains.domain);
}

export function getRootDomain(domain: string) {
  return getDatabase().select().from(rootDomains).where(eq(rootDomains.domain, domain)).get();
}

export async function countRootDomains() {
  const [result] = await getDatabase().select({ count: count() }).from(rootDomains);
  return result;
}
