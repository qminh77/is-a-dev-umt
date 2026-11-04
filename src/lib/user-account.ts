import "server-only";
import { getDataBindings } from "@/lib/db/bindings";
import { createDnsBatchProvider } from "./cloudflare";
import { deleteAccount } from "./db/account-deletion";

export function deleteUserAccount(userId: string) {
  return deleteAccount(getDataBindings(), createDnsBatchProvider(), userId);
}
