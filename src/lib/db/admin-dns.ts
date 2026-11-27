import { serializeDnsRecord, type DnsRecordRow, type SubdomainRow } from "./dns-store";
import { getD1 } from ".";

type AdminSubdomainRow = SubdomainRow & {
  owner_name: string | null;
  owner_email: string;
  record_count: number;
  nameserver_json: string;
  kyc_json: string;
};

export async function readAdminSubdomains({ search = "", status = "", id = "", page = 1 }: {
  search?: string; status?: string; id?: string; page?: number;
}) {
  const { results } = await getD1().prepare(`
    SELECT s.*, u.name AS owner_name, u.email AS owner_email,
      (SELECT count(*) FROM dns_records d WHERE d.subdomain_id = s.id) AS record_count,
      CASE WHEN s.dns_mode = 'DELEGATED' THEN (
        SELECT json_group_array(d.content) FROM dns_records d WHERE d.subdomain_id = s.id AND d.type = 'NS'
      ) ELSE 'null' END AS nameserver_json,
      CASE WHEN k.id IS NULL THEN 'null' ELSE json_object(
        'fullName', k.full_name, 'phone', k.phone, 'address', k.address, 'purpose', k.purpose,
        'status', k.verification_status, 'verifiedAt', k.verified_at
      ) END AS kyc_json
    FROM subdomains s JOIN users u ON u.id = s.user_id
    LEFT JOIN kyc_verifications k ON k.user_id = s.user_id
    WHERE (?1 = '' OR s.status = ?1) AND (?2 = '' OR instr(s.full_domain, ?2) > 0)
      AND (?3 = '' OR s.id = ?3)
    ORDER BY s.created_at DESC, s.id LIMIT 1000 OFFSET ?4
  `).bind(status, search.toLowerCase(), id, (page - 1) * 1000).all<AdminSubdomainRow>();
  return results.map(({ user_id, owner_name, owner_email, record_count, nameserver_json, kyc_json,
    created_at, full_domain, cloudflare_id, proxied, is_favorite, ...row }) => ({
    ...row, proxied: Boolean(proxied), is_favorite: Boolean(is_favorite),
    createdAt: created_at, fullDomain: full_domain, cloudflareId: cloudflare_id, userId: user_id,
    user: { id: user_id, name: owner_name, email: owner_email },
    nameservers: JSON.parse(nameserver_json) as string[] | null,
    kyc: JSON.parse(kyc_json),
    _count: { dnsRecords: record_count },
  }));
}

export async function readAdminDnsRecords(page: number) {
  const { results } = await getD1().prepare(`
    SELECT d.*, s.name AS domain_name, s.domain AS root_domain, s.user_id AS owner_id
    FROM dns_records d JOIN subdomains s ON s.id = d.subdomain_id
    ORDER BY d.created_at DESC, d.id LIMIT 1000 OFFSET ?
  `).bind((page - 1) * 1000).all<DnsRecordRow & { domain_name: string; root_domain: string; owner_id: string }>();
  return results.map(({ domain_name, root_domain, owner_id, ...record }) => ({
    ...serializeDnsRecord(record), subdomain: { name: domain_name, domain: root_domain, user_id: owner_id },
  }));
}
