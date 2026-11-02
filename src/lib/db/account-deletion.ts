import type { DnsBatchProvider } from "../dns/provider-types.ts";
import { removeDnsSelection, resumeSubdomainDnsChange } from "../dns/subdomain-changes.ts";

export class AccountDeletionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function deleteAccount(
  { DB: db, STORAGE: storage }: Pick<CloudflareEnv, "DB" | "STORAGE">,
  provider: DnsBatchProvider, userId: string,
) {
  await db.prepare(`
    INSERT INTO account_deletions(user_id)
    SELECT id FROM users WHERE id = ? AND NOT EXISTS (
      SELECT 1 FROM subscriptions WHERE user_id = users.id AND status = 'PENDING' AND checkout_expires_at >
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
    ON CONFLICT(user_id) DO NOTHING
  `).bind(userId).run();
  if (!await db.prepare("SELECT 1 FROM account_deletions WHERE user_id = ?").bind(userId).first()) {
    if (!await db.prepare("SELECT 1 FROM users WHERE id = ?").bind(userId).first()) {
      throw new AccountDeletionError(404, "Account not found");
    }
    throw new AccountDeletionError(409, "Complete or let the open checkout expire before deleting your account");
  }

  const { results: zones } = await db.prepare("SELECT id FROM subdomains WHERE user_id = ? ORDER BY id LIMIT 250")
    .bind(userId).all<{ id: string }>();
  if (zones.length) {
    const { results: pending } = await db.prepare(`
      SELECT c.subdomain_id FROM subdomain_dns_changes c JOIN subdomains s ON s.id = c.subdomain_id
      WHERE s.user_id = ? ORDER BY c.subdomain_id LIMIT 250
    `).bind(userId).all<{ subdomain_id: string }>();
    for (const { subdomain_id } of pending) await resumeSubdomainDnsChange(db, provider, userId, subdomain_id);
    const result = await removeDnsSelection(db, provider, userId, "DOMAIN", zones.map(({ id }) => id));
    if (result.failed || result.missing.length) {
      throw new AccountDeletionError(503, "DNS cleanup has not finished. Retry account deletion to continue.");
    }
  }

  const inFlight = await db.prepare("SELECT 1 FROM ownership_certificates WHERE user_id = ? AND state = 'PENDING' LIMIT 1")
    .bind(userId).first();
  if (inFlight) throw new AccountDeletionError(409, "A certificate is still being saved. Retry account deletion shortly.");

  const { results: files } = await db.prepare(`
    SELECT object_key FROM ownership_certificates WHERE user_id = ? AND state = 'READY' ORDER BY cert_id LIMIT 100
  `).bind(userId).all<{ object_key: string }>();
  if (files.length) {
    const keys = files.map(({ object_key }) => object_key);
    await storage.delete(keys);
    await db.prepare(`
      DELETE FROM ownership_certificates WHERE user_id = ? AND state = 'READY'
        AND object_key IN (SELECT value FROM json_each(?))
    `).bind(userId, JSON.stringify(keys)).run();
  }

  const canFinish = `EXISTS (SELECT 1 FROM account_deletions WHERE user_id = ?1)
    AND NOT EXISTS (SELECT 1 FROM subdomains WHERE user_id = ?1)
    AND NOT EXISTS (SELECT 1 FROM ownership_certificates WHERE user_id = ?1)`;
  const result = await db.batch([
    ...["phone_login_grants", "contact_messages", "activities"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE user_id = ?1 AND ${canFinish}`).bind(userId)),
    db.prepare(`DELETE FROM users WHERE id = ?1 AND ${canFinish} RETURNING id`).bind(userId),
  ]);
  if (!result.at(-1)?.results.length) {
    throw new AccountDeletionError(503, "Account cleanup has not finished. Retry account deletion to continue.");
  }
}
