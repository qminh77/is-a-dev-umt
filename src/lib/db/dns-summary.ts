import "server-only";
import { getD1 } from ".";

export async function getDnsSummary(userId?: string) {
  const db = getD1();
  const summary = userId
    ? db.prepare(`
        SELECT
          (SELECT count(*) FROM subdomains WHERE user_id = ?1) AS subdomains,
          (SELECT count(*) FROM subdomains WHERE user_id = ?1 AND status = 'ACTIVE') AS active,
          (SELECT count(*) FROM dns_records d JOIN subdomains s ON s.id = d.subdomain_id WHERE s.user_id = ?1) AS records
      `).bind(userId)
    : db.prepare(`
        SELECT
          (SELECT count(*) FROM subdomains) AS subdomains,
          (SELECT count(*) FROM subdomains WHERE status = 'ACTIVE') AS active,
          (SELECT count(*) FROM subdomains WHERE status = 'SUSPENDED') AS suspended,
          (SELECT count(*) FROM subdomains WHERE status = 'PENDING') AS pending,
          (SELECT count(*) FROM dns_records) AS records
      `);
  return (await summary.first<{ subdomains: number; active: number; records: number; suspended?: number; pending?: number }>())!;
}

export async function recentSubdomainSummary(limit: number) {
  const { results } = await getD1().prepare(`
    SELECT s.id, s.name, s.domain, s.full_domain, s.status, s.created_at, u.name AS owner_name, u.email
    FROM subdomains s JOIN users u ON u.id = s.user_id
    ORDER BY s.created_at DESC, s.id LIMIT ?
  `).bind(limit).all<{ id: string; name: string; domain: string; full_domain: string; status: string; created_at: string; owner_name: string | null; email: string }>();
  return results.map(({ owner_name, email, ...subdomain }) => ({ ...subdomain, user: { name: owner_name, email } }));
}
