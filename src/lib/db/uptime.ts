type Status = "UP" | "DOWN";
type Probe = { status: Status; statusCode: number | null; responseTimeMs: number; errorMessage: string | null };
type MonitorFields = { label: string; url: string; checkInterval: number; timeout: number; isActive: boolean };
type MonitorRow = {
  id: string; user_id: string; subdomain_id: string; subdomain_name: string; root_domain: string;
  full_domain: string; domain_status: string; label: string; url: string; check_interval: number;
  timeout: number; is_active: number; last_status: Status | "UNKNOWN" | null;
  last_checked_at: string | null; uptime_percentage: number; created_at: string; updated_at: string;
};
type CheckRow = {
  id: string; status: Status; status_code: number | null; response_time_ms: number | null;
  error_message: string | null; checked_at: string;
};

const monitorFields = `m.id, m.subdomain_id, m.label, m.url, m.check_interval, m.timeout, m.is_active,
  m.last_status, m.last_checked_at, m.uptime_percentage, m.created_at, m.updated_at,
  s.user_id, s.name AS subdomain_name, s.domain AS root_domain, s.full_domain, s.status AS domain_status`;

export class MonitorError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function ownedUrl(db: D1Database, value: string, domain: string, subdomainId: string, userId: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MonitorError(400, "Enter a valid HTTP or HTTPS URL");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) {
    throw new MonitorError(400, "Use an HTTP or HTTPS URL without credentials or a custom port");
  }
  if (url.hostname !== domain.toLowerCase()) {
    const verified = await db.prepare(`
      SELECT 1 FROM custom_domains WHERE domain = ? AND subdomain_id = ? AND user_id = ?
        AND verification_status = 'VERIFIED'
    `).bind(url.hostname, subdomainId, userId).first();
    if (!verified) throw new MonitorError(400, "Use the selected subdomain or its verified custom domain");
  }
  url.hash = "";
  return url;
}

function serializeMonitor(m: MonitorRow) {
  return {
    id: m.id, userId: m.user_id, subdomainId: m.subdomain_id, label: m.label, url: m.url,
    checkInterval: m.check_interval, timeout: m.timeout, isActive: Boolean(m.is_active),
    lastStatus: m.last_status, lastCheckedAt: m.last_checked_at, uptimePercentage: m.uptime_percentage,
    subdomainName: m.subdomain_name, createdAt: m.created_at, updatedAt: m.updated_at,
  };
}

function serializeChecks(checks: CheckRow[]) {
  return checks.map(({ id, status, status_code, response_time_ms, error_message, checked_at }) => ({
    id, status, statusCode: status_code, responseTimeMs: response_time_ms, errorMessage: error_message, checkedAt: checked_at,
  }));
}

export async function listMonitors(db: D1Database, userId: string) {
  const { results } = await db.prepare(`
    SELECT ${monitorFields}
    FROM subdomains s JOIN uptime_monitors m ON m.subdomain_id = s.id
    WHERE s.user_id = ? ORDER BY m.created_at DESC, m.id LIMIT 1000
  `).bind(userId).all<MonitorRow>();
  return results.map(serializeMonitor);
}

async function getMonitor(db: D1Database, id: string, userId: string) {
  const monitor = await db.prepare(`
    SELECT ${monitorFields} FROM uptime_monitors m JOIN subdomains s ON s.id = m.subdomain_id
    WHERE m.id = ? AND s.user_id = ?
  `).bind(id, userId).first<MonitorRow>();
  if (!monitor) throw new MonitorError(404, "Monitor not found");
  return monitor;
}

export async function createMonitor(db: D1Database, userId: string, subdomainId: string, fields: Omit<MonitorFields, "isActive">) {
  const domain = await db.prepare("SELECT full_domain FROM subdomains WHERE id = ? AND user_id = ? AND status = 'ACTIVE'")
    .bind(subdomainId, userId).first<string>("full_domain");
  if (!domain) throw new MonitorError(404, "Active subdomain not found");
  const url = await ownedUrl(db, fields.url, domain, subdomainId, userId);
  const id = crypto.randomUUID();
  const created = await db.prepare(`
    INSERT INTO uptime_monitors(id, subdomain_id, label, url, check_interval, timeout)
    SELECT ?, id, ?, ?, ?, ? FROM subdomains
    WHERE id = ? AND user_id = ? AND full_domain = ? AND status = 'ACTIVE'
    RETURNING id, subdomain_id, label, url, check_interval, timeout, is_active,
      last_status, last_checked_at, uptime_percentage, created_at, updated_at
  `).bind(id, fields.label, url.href, fields.checkInterval, fields.timeout,
    subdomainId, userId, domain).first<Omit<MonitorRow, "user_id" | "subdomain_name" | "root_domain" | "full_domain" | "domain_status">>();
  if (!created) throw new MonitorError(404, "Active subdomain not found");
  return { ...created, user_id: userId, is_active: Boolean(created.is_active) };
}

const ownerCheck = `EXISTS (SELECT 1 FROM subdomains s WHERE s.id = uptime_monitors.subdomain_id AND s.user_id = ?)`;

export async function updateMonitor(db: D1Database, userId: string, id: string, fields?: Partial<MonitorFields>) {
  const monitor = await getMonitor(db, id, userId);
  const url = fields?.url === undefined ? null
    : (await ownedUrl(db, fields.url, monitor.full_domain, monitor.subdomain_id, userId)).href;
  const isActive = fields?.isActive === undefined ? null : Number(fields.isActive);
  const updated = await db.prepare(`
    UPDATE uptime_monitors SET label = coalesce(?, label), url = coalesce(?, url),
      check_interval = coalesce(?, check_interval), timeout = coalesce(?, timeout),
      is_active = CASE WHEN ? THEN 1 - is_active ELSE coalesce(?, is_active) END,
      check_token = CASE WHEN ? IS NOT NULL AND ? <> url THEN NULL ELSE check_token END,
      check_until = CASE WHEN ? IS NOT NULL AND ? <> url THEN NULL ELSE check_until END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND ${ownerCheck} RETURNING id
  `).bind(fields?.label ?? null, url, fields?.checkInterval ?? null, fields?.timeout ?? null,
    Number(fields === undefined), isActive, url, url, url, url, id, userId).first();
  if (!updated) throw new MonitorError(404, "Monitor not found");
}

export async function deleteMonitor(db: D1Database, userId: string, id: string) {
  const deleted = await db.prepare(`DELETE FROM uptime_monitors WHERE id = ? AND ${ownerCheck} RETURNING id`)
    .bind(id, userId).first();
  if (!deleted) throw new MonitorError(404, "Monitor not found");
}

export async function runMonitorCheck(db: D1Database, userId: string, id: string, fetchTarget: typeof fetch = fetch) {
  const monitor = await getMonitor(db, id, userId);
  if (monitor.domain_status !== "ACTIVE") throw new MonitorError(409, "Monitoring requires an active subdomain");
  const target = await ownedUrl(db, monitor.url, monitor.full_domain, monitor.subdomain_id, userId);
  const token = crypto.randomUUID();
  const claimed = await db.prepare(`
    UPDATE uptime_monitors SET check_token = ?, check_until = unixepoch() + timeout + 10
    WHERE id = ? AND url = ? AND timeout = ? AND (check_until IS NULL OR check_until <= unixepoch())
      AND EXISTS (SELECT 1 FROM subdomains s WHERE s.id = uptime_monitors.subdomain_id
        AND s.user_id = ? AND s.status = 'ACTIVE' AND (s.full_domain = ? OR EXISTS (
          SELECT 1 FROM custom_domains c WHERE c.domain = ? AND c.user_id = s.user_id
            AND c.subdomain_id = s.id AND c.verification_status = 'VERIFIED'
        )))
    RETURNING id
  `).bind(token, id, monitor.url, monitor.timeout, userId, target.hostname, target.hostname).first();
  if (!claimed) throw new MonitorError(409, "A check is in progress or the monitor changed");

  const start = Date.now();
  let result: Probe;
  try {
    const response = await fetchTarget(target.href, {
      method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(monitor.timeout * 1000),
      cache: "no-store",
    });
    await response.body?.cancel();
    result = { status: response.status < 500 ? "UP" : "DOWN",
      statusCode: response.status, responseTimeMs: Date.now() - start, errorMessage: null };
  } catch {
    result = { status: "DOWN", statusCode: null, responseTimeMs: Date.now() - start,
      errorMessage: "The host did not respond to the check" };
  }

  const checkedAt = new Date().toISOString();
  const since = new Date(Date.parse(checkedAt) - 30 * 86_400_000).toISOString();
  const [saved] = await db.batch([
    db.prepare(`
      INSERT INTO uptime_checks(id, monitor_id, status, status_code, response_time_ms, error_message, checked_at)
      SELECT ?, m.id, ?, ?, ?, ?, ? FROM uptime_monitors m JOIN subdomains s ON s.id = m.subdomain_id
      WHERE m.id = ? AND m.check_token = ? AND s.user_id = ? AND s.status = 'ACTIVE'
      RETURNING id
    `).bind(crypto.randomUUID(), result.status, result.statusCode, result.responseTimeMs, result.errorMessage,
      checkedAt, id, token, userId),
    db.prepare(`
      UPDATE uptime_monitors SET last_status = ?, last_checked_at = ?,
        uptime_percentage = (
          SELECT coalesce(round(100.0 * count(*) FILTER (WHERE status = 'UP') / nullif(count(*), 0), 2), 100)
          FROM uptime_checks WHERE monitor_id = ? AND checked_at >= ?
        ),
        check_token = NULL, check_until = NULL, updated_at = ?
      WHERE id = ? AND check_token = ? AND EXISTS (
        SELECT 1 FROM subdomains s WHERE s.id = uptime_monitors.subdomain_id AND s.user_id = ? AND s.status = 'ACTIVE'
      )
    `).bind(result.status, checkedAt, id, since, checkedAt, id, token, userId),
  ]);
  if (!saved.results[0]) throw new MonitorError(409, "The monitor changed while this check was running");
  const { results: recent } = await db.prepare(`
    SELECT c.id, c.status, c.status_code, c.response_time_ms, c.error_message, c.checked_at
    FROM uptime_checks c JOIN uptime_monitors m ON m.id = c.monitor_id JOIN subdomains s ON s.id = m.subdomain_id
    WHERE c.monitor_id = ? AND s.user_id = ? ORDER BY c.checked_at DESC, c.id LIMIT 10
  `).bind(id, userId).all<CheckRow>();
  return {
    check: result, recentChecks: serializeChecks(recent),
    domain: { name: monitor.subdomain_name, domain: monitor.root_domain },
  };
}

export async function getAdminMonitors(db: D1Database, page: number) {
  const { results } = await db.prepare(`
    WITH listed AS (SELECT id FROM uptime_monitors ORDER BY created_at DESC, id LIMIT 1000 OFFSET ?)
    SELECT ${monitorFields}, u.name AS owner_name, u.email AS owner_email,
      (SELECT json_group_array(json_object('id', c.id, 'status', c.status, 'status_code', c.status_code,
        'response_time_ms', c.response_time_ms, 'error_message', c.error_message, 'checked_at', c.checked_at))
        FROM (SELECT * FROM uptime_checks WHERE monitor_id = m.id ORDER BY checked_at DESC, id LIMIT 10) c
      ) AS recent
    FROM listed JOIN uptime_monitors m ON m.id = listed.id
    JOIN subdomains s ON s.id = m.subdomain_id JOIN users u ON u.id = s.user_id
    ORDER BY m.created_at DESC, m.id
  `).bind((page - 1) * 1000).all<MonitorRow & { owner_name: string | null; owner_email: string; recent: string }>();
  return results.map((monitor) => ({
    ...serializeMonitor(monitor),
    userName: monitor.owner_name, userEmail: monitor.owner_email,
    recentChecks: serializeChecks(JSON.parse(monitor.recent) as CheckRow[]),
  }));
}

export function getPublicMonitorStatus(db: D1Database, id: string) {
  return db.prepare("SELECT last_status, uptime_percentage FROM uptime_monitors WHERE id = ?").bind(id)
    .first<{ last_status: Status | "UNKNOWN" | null; uptime_percentage: number }>();
}
