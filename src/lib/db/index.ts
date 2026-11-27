import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";

export function getD1(): D1Database {
  return getCloudflareContext().env.DB;
}

export function getDatabase() {
  return drizzle(getD1());
}
