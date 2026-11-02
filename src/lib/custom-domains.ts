type Resolution = "MATCH" | "MISSING" | "UNAVAILABLE";
type DomainRow = {
  id: string; user_id: string; domain: string; subdomain_id: string | null;
  verification_token: string; verification_status: "PENDING" | "VERIFIED" | "FAILED";
  ssl_status: "PENDING" | "ACTIVE" | "FAILED"; created_at: string; updated_at: string;
};

export class CustomDomainError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function normalizeDomain(value: string) {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    throw new CustomDomainError(400, "Invalid domain format");
  }
  const domain = url.hostname.toLowerCase().replace(/\.$/, "");
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port ||
      domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/.test(domain)) {
    throw new CustomDomainError(400, "Invalid domain format");
  }
  return domain;
}

export async function checkDnsTxtRecord(domain: string, token: string): Promise<Resolution> {
  const endpoint = new URL("https://cloudflare-dns.com/dns-query");
  endpoint.search = new URLSearchParams({ name: domain, type: "TXT" }).toString();
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/dns-json" }, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return "UNAVAILABLE";
    const result = await response.json() as { Status?: number; TC?: boolean; Answer?: { name?: string; type?: number; data?: string }[] };
    if (result.TC) return "UNAVAILABLE";
    if (result.Status === 3) return "MISSING";
    if (result.Status !== 0) return "UNAVAILABLE";
    return result.Answer?.some(({ name, type, data }) =>
      type === 16 && name?.toLowerCase().replace(/\.$/, "") === domain && (data === token || data === `"${token}"`)
    ) ? "MATCH" : "MISSING";
  } catch {
    return "UNAVAILABLE";
  }
}

export async function getCustomDomains(db: D1Database, userId: string) {
  const { results } = await db.prepare(`
    SELECT c.*, s.name AS subdomain_name FROM custom_domains c
    LEFT JOIN subdomains s ON s.id = c.subdomain_id AND s.user_id = c.user_id
    WHERE c.user_id = ? ORDER BY c.created_at DESC, c.id LIMIT 1000
  `).bind(userId).all<DomainRow & { subdomain_name: string | null }>();
  return results.map((d) => ({
    id: d.id, userId: d.user_id, domain: d.domain, subdomainId: d.subdomain_id,
    verificationToken: d.verification_token, verificationStatus: d.verification_status,
    sslStatus: d.ssl_status, subdomainName: d.subdomain_name, createdAt: d.created_at, updatedAt: d.updated_at,
  }));
}

export async function addCustomDomain(db: D1Database, userId: string, value: string, subdomainId: string | null) {
  const domain = normalizeDomain(value.trim());
  if (subdomainId && !await db.prepare("SELECT id FROM subdomains WHERE id = ? AND user_id = ?")
    .bind(subdomainId, userId).first()) {
    throw new CustomDomainError(404, "Subdomain not found");
  }
  const token = `umt-verify-${crypto.randomUUID().replaceAll("-", "")}`;
  const row = await db.prepare(`
    INSERT INTO custom_domains (id, user_id, domain, subdomain_id, verification_token)
    SELECT ?1, ?2, ?3, ?4, ?5
    WHERE (?4 IS NULL OR EXISTS (SELECT 1 FROM subdomains WHERE id = ?4 AND user_id = ?2))
      AND NOT EXISTS (SELECT 1 FROM custom_domains WHERE domain = ?3 AND verification_status = 'VERIFIED')
      AND NOT EXISTS (SELECT 1 FROM root_domains WHERE domain = ?3 OR ?3 LIKE '%.' || domain)
    ON CONFLICT (user_id, domain) DO NOTHING RETURNING *
  `).bind(crypto.randomUUID(), userId, domain, subdomainId, token).first<DomainRow>();
  if (!row) throw new CustomDomainError(409, "This domain is already registered or reserved");
  return row;
}

export async function verifyCustomDomain(
  db: D1Database, id: string, userId: string,
  resolve: (domain: string, token: string) => Promise<Resolution> = checkDnsTxtRecord,
) {
  const row = await db.prepare(`
    SELECT c.domain, c.verification_token,
      EXISTS (SELECT 1 FROM root_domains r WHERE r.domain = c.domain OR c.domain LIKE '%.' || r.domain) AS reserved
    FROM custom_domains c WHERE c.id = ? AND c.user_id = ?
  `).bind(id, userId).first<{ domain: string; verification_token: string; reserved: number }>();
  if (!row) throw new CustomDomainError(404, "Domain not found");
  if (row.reserved) throw new CustomDomainError(409, "This domain is reserved");
  const result = await resolve(row.domain, row.verification_token);
  if (result === "UNAVAILABLE") throw new CustomDomainError(503, "DNS verification is temporarily unavailable");

  const verified = result === "MATCH";
  const updated = await db.prepare(`
    UPDATE custom_domains SET verification_status = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ?2 AND user_id = ?3 AND verification_token = ?4
      AND NOT EXISTS (SELECT 1 FROM root_domains r WHERE r.domain = ?5 OR ?5 LIKE '%.' || r.domain)
      AND (?1 <> 'VERIFIED' OR NOT EXISTS (
        SELECT 1 FROM custom_domains AS existing WHERE existing.domain = ?5
          AND existing.id <> ?2 AND existing.verification_status = 'VERIFIED'
      ))
    RETURNING id
  `).bind(verified ? "VERIFIED" : "FAILED", id, userId, row.verification_token, row.domain).first();
  if (!updated) throw new CustomDomainError(409, "The domain claim changed or another claim is already verified");
  if (!verified) throw new CustomDomainError(400, "TXT record not found. Add the verification token and try again.");
}

export async function deleteCustomDomain(db: D1Database, id: string, userId: string) {
  const removed = await db.prepare("DELETE FROM custom_domains WHERE id = ? AND user_id = ? RETURNING id")
    .bind(id, userId).first();
  return Boolean(removed);
}
