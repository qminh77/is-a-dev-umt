import { getOwnedSubdomains, type DnsRecordRow, type SubdomainRow } from "../db/dns-store.ts";
import { assertNoSubdomainDnsChange, DnsOperationError, withDnsLease } from "./lease.ts";
import { confirmsRecordData } from "./record-values.ts";
import { recordMarker, type DnsRecordData, type ProviderRecord, type RegistrationDnsProvider } from "./provider-types.ts";

interface Registration {
  userId: string;
  name: string;
  domain: string;
  zoneId: string;
  limit: number;
  mode: SubdomainRow["dns_mode"];
  records: DnsRecordData[];
}

function sameRequest(saved: DnsRecordRow[], requested: DnsRecordData[]) {
  return saved.length === requested.length && requested.every((input) =>
    saved.some((record) => record.name === input.name && record.type === input.type &&
      record.content === input.content && record.ttl === input.ttl &&
      Boolean(record.proxied) === Boolean(input.proxied) &&
      record.priority === (input.priority ?? null))
  );
}

async function reserveSubdomain(db: D1Database, input: Registration) {
  const id = crypto.randomUUID();
  const primary = input.records[0];
  const [reservation] = await db.batch([
    db.prepare(`
      INSERT INTO subdomains (id, user_id, name, domain, target, type, proxied, dns_mode)
      SELECT ?, u.id, ?, r.domain, ?, ?, ?, ?
      FROM users u CROSS JOIN root_domains r
      WHERE u.id = ? AND u.is_active = 1 AND u.is_banned = 0
        AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
        AND r.domain = ? AND r.zone_id = ? AND r.is_active = 1
        AND NOT EXISTS (SELECT 1 FROM reserved_names WHERE name = ?)
        AND (SELECT count(*) FROM subdomains WHERE user_id = u.id) < ?
      ON CONFLICT (domain, name) DO NOTHING
    `).bind(id, input.name, input.mode === "DELEGATED" ? null : primary.content,
      primary.type, primary.proxied ? 1 : 0, input.mode, input.userId,
      input.domain, input.zoneId, input.name, input.limit),
    ...input.records.map((record) => db.prepare(`
      INSERT INTO dns_records (id, subdomain_id, type, name, content, ttl, proxied, priority)
      SELECT ?, id, ?, ?, ?, ?, ?, ? FROM subdomains WHERE id = ?
    `).bind(crypto.randomUUID(), record.type, record.name, record.content, record.ttl,
      record.proxied ? 1 : 0, record.priority ?? null, id)),
  ]);
  if (reservation.meta.changes === 1) return id;
  const existing = await db.prepare("SELECT id, user_id FROM subdomains WHERE domain = ? AND name = ?")
    .bind(input.domain, input.name).first<Pick<SubdomainRow, "id" | "user_id">>();
  if (existing) {
    if (existing.user_id !== input.userId) throw new DnsOperationError(409, "Subdomain already taken");
    return existing.id;
  }
  const count = await db.prepare("SELECT count(*) AS count FROM subdomains WHERE user_id = ?")
    .bind(input.userId).first<number>("count");
  if ((count ?? 0) >= input.limit) {
    throw new DnsOperationError(429, `Subdomain limit (${input.limit}) reached. Upgrade your plan.`);
  }
  throw new DnsOperationError(409, "Domain registration is currently unavailable");
}

function confirmProviderRecords(local: DnsRecordRow[], returned: ProviderRecord[]) {
  const ids = new Map<string, string>();
  const seen = new Set<string>();
  for (const record of returned) {
    const localRecord = local.find((row) => record.comment === recordMarker(row.id));
    if (!localRecord || !confirmsRecordData({
      ...localRecord, proxied: Boolean(localRecord.proxied), priority: localRecord.priority ?? undefined,
    }, record) ||
        !/^[a-f0-9]{32}$/i.test(record.id) || ids.has(localRecord.id) || seen.has(record.id)) {
      throw new DnsOperationError(502, "DNS provider records could not be confirmed");
    }
    ids.set(localRecord.id, record.id);
    seen.add(record.id);
  }
  return ids;
}

export async function registerSubdomain(db: D1Database, provider: RegistrationDnsProvider, input: Registration) {
  const id = await reserveSubdomain(db, input);
  return withDnsLease(db, id, async (token) => {
    await assertNoSubdomainDnsChange(db, id);
    const zone = await db.prepare(`
      SELECT r.zone_id FROM subdomains s JOIN root_domains r ON r.domain = s.domain
      WHERE s.id = ? AND s.user_id = ? AND r.is_active = 1
    `).bind(id, input.userId).first<string>("zone_id");
    if (zone !== input.zoneId) throw new DnsOperationError(503, "DNS zone is unavailable");

    const [subdomain] = await getOwnedSubdomains(db, input.userId, id);
    const { results: records } = await db.prepare("SELECT * FROM dns_records WHERE subdomain_id = ?")
      .bind(id).all<DnsRecordRow>();
    if (!subdomain || subdomain.dns_mode !== input.mode || !sameRequest(records, input.records)) {
      throw new DnsOperationError(409, "Subdomain already taken");
    }
    if (subdomain.status === "ACTIVE") return { subdomain, created: false };
    if (subdomain.status !== "PENDING" || records.some((record) => record.status !== "PENDING")) {
      throw new DnsOperationError(409, "Subdomain already taken");
    }

    const found = await provider.listAtName(zone, subdomain.full_domain);
    if (found.some((record) => !records.some((row) => record.comment === recordMarker(row.id)))) {
      throw new DnsOperationError(409, "This subdomain already has records in the DNS zone");
    }
    const confirmed = confirmProviderRecords(records, found);
    const missing = records.filter((row) => !confirmed.has(row.id));
    const newRecords = missing.length === 0 ? [] : await provider.createBatch(zone, missing.map((row) => ({
      type: row.type,
      name: row.name,
      content: row.content,
      ttl: row.ttl,
      ...(row.proxied ? { proxied: true } : {}),
      ...(row.priority !== null ? { priority: row.priority } : {}),
      comment: recordMarker(row.id),
    })));
    const providerIds = confirmProviderRecords(records, [...found, ...newRecords]);
    if (providerIds.size !== records.length) {
      throw new DnsOperationError(502, "DNS provider did not confirm every record");
    }

    const changes = await db.batch([
      ...records.map((row) => db.prepare(`
        UPDATE dns_records SET status = 'ACTIVE', cloudflare_id = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND status = 'PENDING' AND EXISTS (
          SELECT 1 FROM dns_mutation_leases WHERE subdomain_id = ? AND token = ?
        )
      `).bind(providerIds.get(row.id), row.id, id, token)),
      db.prepare(`
        UPDATE subdomains SET status = 'ACTIVE', cloudflare_id = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND status = 'PENDING' AND EXISTS (
          SELECT 1 FROM dns_mutation_leases WHERE subdomain_id = ? AND token = ?
        ) AND NOT EXISTS (SELECT 1 FROM dns_records WHERE subdomain_id = ? AND status <> 'ACTIVE')
      `).bind(input.mode === "DELEGATED" ? null : providerIds.get(records[0].id), id, id, token, id),
    ]);
    if (changes.some((result) => result.meta.changes !== 1)) {
      throw new DnsOperationError(503, "DNS registration is awaiting synchronization");
    }
    const [registered] = await getOwnedSubdomains(db, input.userId, id);
    return { subdomain: registered, created: true };
  });
}
