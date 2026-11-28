import { dispatchWebhooks } from "../src/lib/webhook-dispatch";
import { cleanPendingCertificates } from "../src/lib/db/ownership-certificates";

export async function runScheduled(cron: string, env: CloudflareEnv) {
  if (cron === "* * * * *") {
    await dispatchWebhooks(env.DB, { allowedHosts: env.WEBHOOK_ALLOWED_HOSTS, appUrl: env.APP_URL });
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  for (const table of ["rate_limits", "phone_challenges", "phone_login_grants", "account_tokens", "dns_deletion_receipts"]) {
    await env.DB.prepare(`
      DELETE FROM ${table} WHERE rowid IN (
        SELECT rowid FROM ${table} WHERE expires_at <= ? ORDER BY expires_at LIMIT 5000
      )
    `).bind(now).run();
  }
  await cleanPendingCertificates(env, now);
}
