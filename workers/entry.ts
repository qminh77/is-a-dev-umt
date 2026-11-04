import nextWorker from "../.open-next/worker.js";
import { hashKey, takeRateLimit } from "../src/lib/security/rate-limit";
import { rejectsRequestOrigin } from "../src/lib/security/request-origin";
import { apiRequestsPerMinute } from "../src/lib/security/api-limits.js";
import { brand } from "../packages/sdk/src/brand";
import { runScheduled } from "./scheduled";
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

  scheduled(event: ScheduledController, env: CloudflareEnv) {
    return runScheduled(event.cron, env);
  },
};

export default worker;
