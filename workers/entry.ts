import nextWorker from "../.open-next/worker.js";
import { hashKey, takeRateLimit } from "../src/lib/security/rate-limit";
import { rejectsRequestOrigin } from "../src/lib/security/request-origin";
import { apiRequestsPerMinute } from "../src/lib/security/api-limits.js";
import { brand } from "../packages/sdk/src/brand";
import { dispatchWebhooks } from "../src/lib/webhook-dispatch";
import { cleanPendingCertificates } from "../src/lib/db/ownership-certificates";
import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types";

function apiError(error: string, status: number, retryAfter: number) {
  return Response.json({ error }, {
    status,
    headers: { "Cache-Control": "no-store", "Retry-After": String(retryAfter) },
  });
}

const worker = {
  async fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    if (rejectsRequestOrigin(request, env.APP_URL ?? brand.url, !env.APP_URL)) {
      return Response.json({ error: "CSRF validation failed" }, { status: 403 });
    }
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/") && request.method !== "OPTIONS") {
      const ip = request.headers.get("cf-connecting-ip") || "local";
      try {
        const key = await hashKey(`api:${ip}`);
        if (!(await takeRateLimit(env.DB, key, apiRequestsPerMinute, 60))) {
          return apiError("Too many requests", 429, 60);
        }
      } catch {
        console.error("API rate limiter unavailable");
        return apiError("Service temporarily unavailable", 503, 10);
      }
    }
    return nextWorker.fetch(request, env, ctx);
  },

  async scheduled(event: ScheduledController, env: CloudflareEnv) {
    if (event.cron === "* * * * *") {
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
  },
};

export default worker;
