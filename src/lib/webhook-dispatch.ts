import { brand } from "../../packages/sdk/src/brand.ts";
import { WebhookError, type Destination } from "./db/webhooks.ts";
import type { WebhookEvent } from "./webhook-events.ts";

type Job = { id: string; webhook_id: string; revision: number; event: string; body: string; attempt: number };
type Result = { status: number; ok: boolean; response_body: string; duration_ms: number; retry: boolean };
type Options = { allowedHosts?: string; appUrl?: string; fetch?: typeof fetch };

function normalizeHost(value: string) {
  return value.toLowerCase().replace(/\.$/, "");
}

export async function validateWebhookTarget(db: D1Database, userId: string, value: string, options: Options = {}) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new WebhookError(400, "Enter a valid HTTPS webhook URL");
  }
  const hostname = normalizeHost(url.hostname);
  const appHost = options.appUrl ? normalizeHost(new URL(options.appUrl).hostname) : brand.domain;
  const labels = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
      hostname.length > 253 || !labels.test(hostname) || hostname === appHost || hostname === brand.domain ||
      /\.(localhost|local|internal|home\.arpa)$/.test(hostname)) {
    throw new WebhookError(400, "Use a public HTTPS hostname without credentials or a custom port");
  }

  const operatorApproved = options.allowedHosts?.split(",").some((host) => normalizeHost(host.trim()) === hostname);
  if (!operatorApproved && !await db.prepare(`
    SELECT 1 FROM subdomains WHERE user_id = ?1 AND full_domain = ?2 AND status = 'ACTIVE'
    UNION ALL
    SELECT 1 FROM custom_domains WHERE user_id = ?1 AND domain = ?2 AND verification_status = 'VERIFIED'
    LIMIT 1
  `).bind(userId, hostname).first()) {
    throw new WebhookError(400, "Webhook host must belong to your account or be an approved integration");
  }
  url.hostname = hostname;
  return url.href;
}

async function readResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const text = new TextDecoder();
  const limit = 10_000;
  let count = 0;
  let value = "";
  try {
    while (count < limit) {
      const part = await reader.read();
      if (part.done) break;
      const usable = part.value.subarray(0, limit - count);
      count += usable.byteLength;
      value += text.decode(usable, { stream: true });
    }
    return value + text.decode();
  } catch {
    return value;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function send(db: D1Database, destination: Destination, id: string, body: string, options: Options): Promise<Result> {
  let url: string;
  try {
    url = await validateWebhookTarget(db, destination.user_id, destination.url, options);
  } catch (error) {
    if (error instanceof WebhookError) {
      return { status: 0, ok: false, response_body: error.message, duration_ms: 0, retry: false };
    }
    throw error;
  }
  const headers = new Headers({
    "Content-Type": "application/json", "User-Agent": `${brand.name}-Webhook/1.0`,
    [`X-${brand.name}-Delivery-Id`]: id,
  });
  if (destination.secret) {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(destination.secret),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
    headers.set(`X-${brand.name}-Signature-256`, Array.from(new Uint8Array(signature), (byte) =>
      byte.toString(16).padStart(2, "0")).join(""));
  }
  const start = Date.now();
  try {
    const response = await (options.fetch ?? fetch)(url, {
      method: "POST", headers, body, signal: AbortSignal.timeout(8000), redirect: "manual",
    });
    const data = await readResponse(response);
    const retry = [408, 425, 429].includes(response.status) || response.status >= 500;
    return { status: response.status, ok: response.ok, response_body: data, duration_ms: Date.now() - start, retry };
  } catch {
    return { status: 0, ok: false, response_body: "Webhook destination did not respond",
      duration_ms: Date.now() - start, retry: true };
  }
}

function recordAttempt(db: D1Database, destination: Destination,
  job: Pick<Job, "id" | "event" | "body" | "attempt">, result: Result, retries: number, lease?: string) {
  const jobFilter = lease === undefined ? "" :
    "AND EXISTS (SELECT 1 FROM webhook_jobs WHERE id = ? AND lease_token = ?)";
  const values = lease === undefined ? [] : [job.id, lease];
  return [
    db.prepare(`
      INSERT INTO webhook_deliveries(id, webhook_id, event, url, status, ok, request_body, response_body, duration_ms,
        attempt, max_retries)
      SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM webhooks WHERE id = ? AND revision = ? ${jobFilter}
    `).bind(crypto.randomUUID(), job.event, destination.url, result.status, Number(result.ok), job.body.slice(0, 10_000),
      result.response_body, result.duration_ms, job.attempt, retries, destination.id, destination.revision, ...values),
    db.prepare(`
      UPDATE webhooks SET last_status = ?, last_sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND revision = ? ${jobFilter}
    `).bind(result.status, destination.id, destination.revision, ...values),
  ];
}

export async function enqueueWebhooks(db: D1Database, userId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data });
  if (body.length > 50_000) throw new WebhookError(413, "Webhook event payload is too large");
  const result = await db.prepare(`
    INSERT INTO webhook_jobs(id, webhook_id, revision, event, body, due_at)
    SELECT lower(hex(randomblob(16))), w.id, w.revision, e.event, ?, unixepoch()
    FROM webhooks w JOIN webhook_events e ON e.webhook_id = w.id JOIN users u ON u.id = w.user_id
    WHERE w.user_id = ? AND e.event = ? AND w.is_active = 1
      AND ((u.is_active = 1 AND u.is_banned = 0) OR e.event = 'account.banned')
      AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
  `).bind(body, userId, event).run();
  return result.meta.changes;
}

async function dispatchOne(db: D1Database, options: Options, userId?: string) {
  const lease = crypto.randomUUID();
  const owner = userId === undefined ? "" :
    "AND webhook_id IN (SELECT id FROM webhooks WHERE user_id = ?)";
  const binding = userId === undefined ? [] : [userId];
  const job = await db.prepare(`
    UPDATE webhook_jobs SET lease_token = ?, lease_until = unixepoch() + 30
    WHERE id = (SELECT id FROM webhook_jobs WHERE due_at <= unixepoch() AND
      (lease_until IS NULL OR lease_until <= unixepoch()) ${owner} ORDER BY due_at, id LIMIT 1)
    RETURNING *
  `).bind(lease, ...binding).first<Job>();
  if (!job) return false;

  const endpoint = await db.prepare(`
    SELECT w.id, w.user_id, w.url, w.secret, w.max_retries, w.revision
    FROM webhooks w JOIN users u ON u.id = w.user_id
    WHERE w.id = ? AND w.revision = ? AND w.is_active = 1
      AND ((u.is_active = 1 AND u.is_banned = 0) OR ? = 'account.banned')
      AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
  `).bind(job.webhook_id, job.revision, job.event).first<Destination>();
  const remove = db.prepare("DELETE FROM webhook_jobs WHERE id = ? AND lease_token = ?").bind(job.id, lease);
  if (!endpoint) {
    await remove.run();
    return true;
  }
  const result = await send(db, endpoint, job.id, job.body, options);
  const schedule = result.retry && job.attempt <= endpoint.max_retries ?
    db.prepare(`
      UPDATE webhook_jobs SET due_at = unixepoch() + ?, attempt = attempt + 1, lease_token = NULL, lease_until = NULL
      WHERE id = ? AND lease_token = ?
    `).bind(Math.min(2 ** (job.attempt - 1), 30), job.id, lease) : remove;
  await db.batch([...recordAttempt(db, endpoint, job, result, endpoint.max_retries, lease), schedule]);
  return true;
}

export async function dispatchWebhooks(db: D1Database, options: Options, userId?: string) {
  for (let index = 0; index < (userId ? 3 : 4); index++) {
    if (!await dispatchOne(db, options, userId)) return;
  }
}

export async function testWebhook(db: D1Database, endpoint: Destination, options: Options) {
  const job = { id: crypto.randomUUID(), event: "test.ping", attempt: 1,
    body: JSON.stringify({ event: "test.ping", timestamp: new Date().toISOString(),
      data: { message: `This is a test webhook from ${brand.name}` } }) };
  const result = await send(db, endpoint, job.id, job.body, options);
  await db.batch(recordAttempt(db, endpoint, job, result, 0));
  return { status: result.status, ok: result.ok, duration_ms: result.duration_ms };
}
