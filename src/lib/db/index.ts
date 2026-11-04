import "server-only";
import { getDataBindings } from "@/lib/db/bindings";
import { drizzle } from "drizzle-orm/d1";

export function getD1(): D1Database {
  return getDataBindings().DB;
}

export function getDatabase() {
  return drizzle(getD1());
}
