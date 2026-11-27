import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createDnsBatchProvider } from "./cloudflare";
import { deleteAccount } from "./db/account-deletion";

export function deleteUserAccount(userId: string) {
  return deleteAccount(getCloudflareContext().env, createDnsBatchProvider(), userId);
}
