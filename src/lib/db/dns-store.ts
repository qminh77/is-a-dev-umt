export type DnsType = "A" | "AAAA" | "CNAME" | "TXT" | "MX" | "SRV" | "CAA" | "NS";

export interface DnsRecordRow {
  id: string;
  subdomain_id: string;
  type: DnsType;
  name: string;
  content: string;
  ttl: number;
  proxied: number;
  priority: number | null;
  status: "ACTIVE" | "PENDING" | "FAILED";
  cloudflare_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubdomainRow {
  id: string;
  user_id: string;
  domain: string;
  name: string;
  full_domain: string;
  target: string | null;
  type: DnsType;
  status: "ACTIVE" | "SUSPENDED" | "PENDING" | "FAILED" | "INACTIVE";
  proxied: number;
  cloudflare_id: string | null;
  ssl_status: string | null;
  dns_status: string | null;
  dns_mode: "STANDARD" | "DELEGATED";
  is_favorite: number;
  created_at: string;
  updated_at: string;
}

export function serializeDnsRecord(record: DnsRecordRow) {
  return { ...record, proxied: Boolean(record.proxied) };
}

export function serializeSubdomain(subdomain: SubdomainRow, records: DnsRecordRow[]) {
  return {
    ...subdomain,
    proxied: Boolean(subdomain.proxied),
    is_favorite: Boolean(subdomain.is_favorite),
    dns_records: records.map(serializeDnsRecord),
    nameservers: subdomain.dns_mode === "DELEGATED"
      ? records.filter((record) => record.type === "NS").map((record) => record.content)
      : null,
  };
}

export function getOwnedSubdomain(db: D1Database, userId: string, id: string) {
  return db.prepare("SELECT * FROM subdomains WHERE id = ? AND user_id = ?")
    .bind(id, userId).first<SubdomainRow>();
}

export async function getOwnedSubdomains(db: D1Database, userId: string, id?: string) {
  const ownerFilter = id === undefined ? "s.user_id = ?" : "s.user_id = ? AND s.id = ?";
  const filterValues = id === undefined ? [userId] : [userId, id];
  const [subdomainResult, recordResult] = await db.batch([
    db.prepare(
      `SELECT s.* FROM subdomains s WHERE ${ownerFilter} ORDER BY s.created_at DESC, s.id`
    ).bind(...filterValues),
    db.prepare(`
      SELECT d.* FROM subdomains s JOIN dns_records d ON d.subdomain_id = s.id
      WHERE ${ownerFilter} ORDER BY d.created_at, d.id
    `).bind(...filterValues),
  ]);

  const recordsBySubdomain = new Map<string, DnsRecordRow[]>();
  for (const record of recordResult.results as unknown as DnsRecordRow[]) {
    const records = recordsBySubdomain.get(record.subdomain_id);
    if (records) records.push(record);
    else recordsBySubdomain.set(record.subdomain_id, [record]);
  }
  return (subdomainResult.results as unknown as SubdomainRow[])
    .map((subdomain) => serializeSubdomain(subdomain, recordsBySubdomain.get(subdomain.id) ?? []));
}
