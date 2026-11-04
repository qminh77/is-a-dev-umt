import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { R2Bucket, ScheduledController } from "@cloudflare/workers-types";
import { getWebhookDestination, WebhookError } from "../src/lib/db/webhooks";
import { MonitorError, runMonitorCheck } from "../src/lib/db/uptime";
import { dispatchWebhooks, testWebhook } from "../src/lib/webhook-dispatch";
import { hashKey, takeRateLimit } from "../src/lib/security/rate-limit";
import { apiRequestsPerMinute } from "../src/lib/security/api-limits";
import { runScheduled } from "./scheduled";

type Env = Omit<CloudflareEnv, "STORAGE"> & { CLOUDFLARE_DATA_SECRET?: string; STORAGE: R2Bucket };
const headers = { "Cache-Control": "no-store" };
const encoder = new TextEncoder();
const certificateKey = z.string().regex(/^certificates\/[0-9a-f-]{36}\.pdf$/);
const token = z.string().min(1).max(128);
const owner = z.object({ userId: token, id: token });

const statement = z.object({
  sql: z.string().min(1).max(100_000),
  params: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(100),
});
const query = z.discriminatedUnion("operation", [
  z.object({ operation: z.enum(["all", "run"]), statement }),
  z.object({ operation: z.literal("first"), statement, column: token.optional() }),
  z.object({ operation: z.literal("raw"), statement, columnNames: z.boolean().optional() }),
  z.object({ operation: z.literal("batch"), statements: z.array(statement).min(1).max(256) }),
]);

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}

function authorized(request: Request, secret: string | undefined) {
  const credential = request.headers.get("authorization");
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !credential || !/^Bearer [a-f0-9]{64}$/.test(credential)) return false;
  return timingSafeEqual(encoder.encode(secret), encoder.encode(credential.slice(7)));
}

async function readBody(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    length += next.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new RangeError("Request too large");
    }
    chunks.push(next.value);
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

async function readJson(request: Request, limit: number) {
  return JSON.parse(new TextDecoder().decode(await readBody(request, limit))) as unknown;
}

async function execute(env: Env, request: Request) {
  const input = query.parse(await readJson(request, 1_048_576));
  const prepare = ({ sql, params }: z.infer<typeof statement>) => env.DB.prepare(sql).bind(...params);
  if (input.operation === "batch") return json(await env.DB.batch(input.statements.map(prepare)));
  const sql = prepare(input.statement);
  if (input.operation === "first") return json(await (input.column ? sql.first(input.column) : sql.first()));
  if (input.operation === "raw") return json(await (input.columnNames ? sql.raw({ columnNames: true }) : sql.raw()));
  return json(await (input.operation === "run" ? sql.run() : sql.all()));
}

async function storage(env: Env, request: Request, url: URL) {
  if (request.method === "POST") {
    const { keys } = z.object({ keys: z.array(certificateKey).max(100) }).parse(await readJson(request, 8192));
    if (keys.length) await env.STORAGE.delete(keys);
    return json({ success: true });
  }
  const key = url.searchParams.get("key");
  if (request.method === "HEAD" && key === "health-check") {
    await env.STORAGE.head(key);
    return new Response(null, { headers });
  }
  const id = certificateKey.parse(key);
  if (request.method === "PUT") {
    const content = await readBody(request, 262_144);
    if (new TextDecoder().decode(content.subarray(0, 5)) !== "%PDF-") return json({ error: "Invalid PDF" }, 400);
    await env.STORAGE.put(id, content, { httpMetadata: { contentType: "application/pdf" } });
    return json({ success: true });
  }
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const result = await env.STORAGE.get(id);
  if (!result) return new Response(null, { status: 404, headers });
  return new Response(await result.arrayBuffer(), { headers: {
    ...headers, "Content-Type": result.httpMetadata?.contentType ?? "application/octet-stream",
    "Content-Length": String(result.size),
  } });
}

const dataWorker = {
  async fetch(request: Request, env: Env) {
    if (!authorized(request, env.CLOUDFLARE_DATA_SECRET)) return json({ error: "Unauthorized" }, 401);
    const url = new URL(request.url);
    try {
      if (url.pathname === "/storage") return await storage(env, request, url);
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      if (url.pathname === "/query") return await execute(env, request);
      const input = await readJson(request, 4096);
      if (url.pathname === "/rate") {
        const { ip } = z.object({ ip: token }).parse(input);
        return json({ allowed: await takeRateLimit(env.DB, await hashKey(`api:${ip}`), apiRequestsPerMinute, 60) });
      }
      const options = { allowedHosts: env.WEBHOOK_ALLOWED_HOSTS, appUrl: env.APP_URL };
      if (url.pathname === "/webhook/dispatch") {
        const { userId } = owner.pick({ userId: true }).parse(input);
        await dispatchWebhooks(env.DB, options, userId);
        return json({ success: true });
      }
      const { userId, id } = owner.parse(input);
      if (url.pathname === "/webhook/test") {
        const endpoint = await getWebhookDestination(env.DB, id, userId);
        if (!endpoint) return json({ error: "Webhook not found" }, 404);
        return json(await testWebhook(env.DB, endpoint, options));
      }
      if (url.pathname === "/uptime/check") return json(await runMonitorCheck(env.DB, userId, id));
      return json({ error: "Not found" }, 404);
    } catch (error) {
      if (error instanceof WebhookError || error instanceof MonitorError) return json({ error: error.message }, error.status);
      if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: "Invalid data request" }, 400);
      if (error instanceof RangeError) return json({ error: "Request too large" }, 413);
      const detail = String(error instanceof Error ? error.cause ?? error : "");
      if (detail.includes("UNIQUE constraint failed")) return json({ error: "UNIQUE constraint failed" }, 409);
      if (detail.includes("FOREIGN KEY constraint failed")) return json({ error: "FOREIGN KEY constraint failed" }, 409);
      console.error("Data Worker operation failed", url.pathname);
      return json({ error: "Data service temporarily unavailable" }, 503);
    }
  },

  scheduled(event: ScheduledController, env: Env) {
    return runScheduled(event.cron, env);
  },
};

export default dataWorker;
