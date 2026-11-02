import { serializeDnsRecord, type DnsRecordRow, type SubdomainRow } from "../db/dns-store.ts";
import { assertNoSubdomainDnsChange, dnsLeaseCondition as leaseCondition, DnsOperationError, withDnsLease } from "./lease.ts";
import { qualifyRecordName } from "./record-name.ts";
import {
  canonicalDnsName, recordMarker, type DnsRecordData, type ManagedDnsProvider, type ProviderRecord,
} from "./provider-types.ts";
import { confirmsRecordData, normalizeDnsRecord } from "./record-values.ts";

type RecordUpdate = Pick<DnsRecordRow, "content" | "ttl" | "proxied" | "priority">;
type ManagedSubdomain = SubdomainRow & { zone_id: string };
type ManagedRecord = DnsRecordRow & {
  owning_name: string;
  domain: string;
  zone_id: string;
  dns_mode: SubdomainRow["dns_mode"];
  subdomain_status: SubdomainRow["status"];
};

function assertManaged(subdomain: { dns_mode: string; status: string; zone_id: string }) {
  if (subdomain.dns_mode !== "STANDARD" || subdomain.status !== "ACTIVE") {
    throw new DnsOperationError(409, "DNS records require an active managed subdomain");
  }
  if (!/^[a-f0-9]{32}$/i.test(subdomain.zone_id)) {
    throw new DnsOperationError(503, "DNS zone is unavailable");
  }
}

function getRecord(db: D1Database, userId: string, id: string) {
  return db.prepare(`
    SELECT d.*, s.name AS owning_name, s.domain, s.dns_mode, s.status AS subdomain_status, r.zone_id
    FROM dns_records d JOIN subdomains s ON s.id = d.subdomain_id
    JOIN root_domains r ON r.domain = s.domain
    WHERE d.id = ? AND s.user_id = ?
  `).bind(id, userId).first<ManagedRecord>();
}

export async function getOwnedRecordName(db: D1Database, userId: string, id: string) {
  const record = await getRecord(db, userId, id);
  return record ? qualifyRecordName(record.name, record.owning_name, record.domain) : null;
}

function dataFor(row: DnsRecordRow, name: string): DnsRecordData {
  return {
    type: row.type, name, content: row.content, ttl: row.ttl,
    proxied: ["A", "AAAA", "CNAME"].includes(row.type) ? Boolean(row.proxied) : undefined,
    priority: row.type === "MX" ? row.priority ?? undefined : undefined,
  };
}

function checkProviderConfirmation(record: ProviderRecord, expected: DnsRecordData, id?: string) {
  if (!/^[a-f0-9]{32}$/i.test(record.id) || (id && id !== record.id) ||
      (expected.comment && record.comment !== expected.comment) || !confirmsRecordData(expected, record)) {
    throw new DnsOperationError(502, "DNS provider did not confirm the record");
  }
}

async function findMarked(
  provider: ManagedDnsProvider, zone: string, name: string, localId: string
) {
  const comment = recordMarker(localId);
  const records = await provider.findMarked(zone, name, comment);
  if (records.length > 1 || records.some((record) =>
    record.comment !== comment || canonicalDnsName(record.name) !== name || !/^[a-f0-9]{32}$/i.test(record.id)
  )) {
    throw new DnsOperationError(502, "DNS provider returned conflicting records");
  }
  return records[0] ?? null;
}

async function createRecordUnderLease(
  db: D1Database, provider: ManagedDnsProvider, subdomain: ManagedSubdomain, token: string,
  input: Omit<DnsRecordData, "name"> & { name?: string }, maxRecords: number
) {
  const subdomainId = subdomain.id;
  await assertNoSubdomainDnsChange(db, subdomainId);
  assertManaged(subdomain);
  if (input.type === "NS") throw new DnsOperationError(400, "Use delegated mode for nameservers");

  const name = qualifyRecordName(input.name, subdomain.name, subdomain.domain);
  if (!name) throw new DnsOperationError(400, "DNS record name must belong to this subdomain");
  const value = normalizeDnsRecord({ ...input, name });

  const existing = await db.prepare(`
    SELECT * FROM dns_records WHERE subdomain_id = ? AND type = ? AND name = ? AND content = ?
  `).bind(subdomainId, value.type, name, value.content).first<DnsRecordRow>();
  if (existing && (existing.status !== "PENDING" || existing.cloudflare_id || existing.ttl !== value.ttl
      || Boolean(existing.proxied) !== Boolean(value.proxied) || existing.priority !== (value.priority ?? null))) {
    throw new DnsOperationError(409, "This DNS record already exists");
  }

  const localId = existing?.id ?? crypto.randomUUID();
  if (!existing) {
    const inserted = await db.prepare(`
      INSERT INTO dns_records (id, subdomain_id, type, name, content, ttl, proxied, priority)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM dns_records WHERE subdomain_id = ?) < ? AND ${leaseCondition}
    `).bind(localId, subdomainId, value.type, name, value.content, value.ttl,
      value.proxied ? 1 : 0, value.priority ?? null, subdomainId, maxRecords, subdomainId, token).run();
    if (!inserted.meta.changes) throw new DnsOperationError(429, `DNS record limit (${maxRecords}) reached. Upgrade your plan.`);
  }

  const desired = { ...value, comment: recordMarker(localId) };
  const found = existing ? await findMarked(provider, subdomain.zone_id, name, localId) : null;
  const remote = found ?? await provider.create(subdomain.zone_id, desired);
  checkProviderConfirmation(remote, desired);

  const result = await db.prepare(`
    UPDATE dns_records SET cloudflare_id = ?, status = 'ACTIVE',
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND ${leaseCondition} RETURNING *
  `).bind(remote.id, localId, subdomainId, token).first<DnsRecordRow>();
  if (!result) throw new DnsOperationError(503, "DNS change is awaiting synchronization");

  return { record: serializeDnsRecord(result), subdomain };
}

export async function addManagedRecord(
  db: D1Database, provider: ManagedDnsProvider, userId: string, subdomainId: string,
  input: Omit<DnsRecordData, "name"> & { name?: string }, maxRecords: number
) {
  const read = () => db.prepare(`
    SELECT s.*, r.zone_id FROM subdomains s JOIN root_domains r ON r.domain = s.domain
    WHERE s.id = ? AND s.user_id = ?
  `).bind(subdomainId, userId).first<ManagedSubdomain>();
  if (!await read()) throw new DnsOperationError(404, "Subdomain not found");

  return withDnsLease(db, subdomainId, async (token) => {
    const subdomain = await read();
    if (!subdomain) throw new DnsOperationError(404, "Subdomain not found");
    return createRecordUnderLease(db, provider, subdomain, token, input, maxRecords);
  });
}


async function withManagedRecord<T>(
  db: D1Database, userId: string, id: string,
  action: (record: ManagedRecord, name: string, token: string) => Promise<T>
) {
  const found = await getRecord(db, userId, id);
  if (!found) throw new DnsOperationError(404, "Not found");
  return withDnsLease(db, found.subdomain_id, async (token) => {
    const record = await getRecord(db, userId, id);
    if (!record) throw new DnsOperationError(404, "Not found");
    await assertNoSubdomainDnsChange(db, record.subdomain_id);
    assertManaged({ ...record, status: record.subdomain_status });
    const name = qualifyRecordName(record.name, record.owning_name, record.domain);
    if (!name || record.type === "NS") throw new DnsOperationError(409, "DNS record requires administrator reconciliation");
    return action(record, name, token);
  });
}

async function getVerifiedRecord(db: D1Database, provider: ManagedDnsProvider, local: ManagedRecord, name: string) {
  const id = local.cloudflare_id;
  if (!id) {
    if (local.status !== "PENDING") throw new DnsOperationError(409, "DNS record requires administrator reconciliation");
    const found = await findMarked(provider, local.zone_id, name, local.id);
    if (found && found.type !== local.type) {
      throw new DnsOperationError(409, "DNS provider record does not match this registration");
    }
    return found;
  }
  const conflict = await db.prepare("SELECT 1 FROM dns_records WHERE cloudflare_id = ? AND id <> ? LIMIT 1")
    .bind(id, local.id).first();
  if (!/^[a-f0-9]{32}$/i.test(id) || conflict) {
    throw new DnsOperationError(409, "DNS record requires administrator reconciliation");
  }
  const remote = await provider.get(local.zone_id, id);
  if (remote && (remote.id !== id || canonicalDnsName(remote.name) !== name || remote.type !== local.type ||
      (remote.comment?.startsWith(recordMarker("")) && remote.comment !== recordMarker(local.id)))) {
    throw new DnsOperationError(409, "DNS provider record does not match this registration");
  }
  return remote;
}

type RecordPatch = { content?: string; ttl?: number; proxied?: boolean; priority?: number };

async function updateRecordUnderLease(
  db: D1Database, provider: ManagedDnsProvider, record: ManagedRecord, name: string, token: string,
  patch: RecordPatch
) {
  const id = record.id;
  const expected = normalizeDnsRecord({ ...dataFor(record, name), ...patch });
  const saved = await db.prepare("SELECT content, ttl, proxied, priority FROM dns_record_updates WHERE record_id = ?")
    .bind(id).first<RecordUpdate>();
  if (saved && (saved.content !== expected.content || saved.ttl !== expected.ttl ||
      Boolean(saved.proxied) !== Boolean(expected.proxied) || saved.priority !== (expected.priority ?? null))) {
    throw new DnsOperationError(409, "Retry the pending DNS update before submitting a different change");
  }
  const duplicate = await db.prepare(`
    SELECT 1 FROM dns_records WHERE subdomain_id = ? AND id <> ? AND type = ? AND name = ? AND content = ?
  `).bind(record.subdomain_id, id, record.type, name, expected.content).first();
  if (duplicate) throw new DnsOperationError(409, "This DNS record already exists");

  const remote = await getVerifiedRecord(db, provider, record, name);
  if (!remote) throw new DnsOperationError(409, "DNS provider record is missing");
  if (!saved) {
    const stored = await db.prepare(`
      INSERT INTO dns_record_updates (record_id, content, ttl, proxied, priority)
      SELECT ?, ?, ?, ?, ? WHERE ${leaseCondition}
    `).bind(id, expected.content, expected.ttl, expected.proxied ? 1 : 0, expected.priority ?? null,
      record.subdomain_id, token).run();
    if (!stored.meta.changes) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
  }

  const changed = !confirmsRecordData(expected, remote);
  const confirmed = !changed ? remote
    : await provider.update(record.zone_id, remote.id, expected);
  checkProviderConfirmation(confirmed, expected, remote.id);

  const [update] = await db.batch<DnsRecordRow>([
    db.prepare(`
      UPDATE dns_records SET name = ?, content = ?, ttl = ?, proxied = ?, priority = ?, status = 'ACTIVE',
        cloudflare_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND ${leaseCondition} RETURNING *
    `).bind(name, expected.content, expected.ttl, expected.proxied ? 1 : 0, expected.priority ?? null,
      remote.id, id, record.subdomain_id, token),
    db.prepare(`
      UPDATE subdomains SET target = ?, proxied = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND cloudflare_id = ? AND ${leaseCondition}
    `).bind(expected.content, expected.proxied ? 1 : 0, record.subdomain_id, remote.id, record.subdomain_id, token),
    db.prepare(`DELETE FROM dns_record_updates WHERE record_id = ? AND ${leaseCondition}`)
      .bind(id, record.subdomain_id, token),
  ]);
  if (!update.results[0]) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
  return { record: serializeDnsRecord(update.results[0]), changed };
}

export async function editManagedRecord(
  db: D1Database, provider: ManagedDnsProvider, userId: string, id: string, patch: RecordPatch
) {
  return withManagedRecord(db, userId, id, async (record, name, token) => {
    const result = await updateRecordUnderLease(db, provider, record, name, token, patch);
    return result.record;
  });
}

export async function setDynamicAddress(
  db: D1Database, provider: ManagedDnsProvider, userId: string, hostname: string,
  type: "A" | "AAAA", content: string, maxRecords: number
) {
  const read = () => db.prepare(`
    SELECT s.*, r.zone_id FROM subdomains s JOIN root_domains r ON r.domain = s.domain
    WHERE s.full_domain = ? AND s.user_id = ?
  `).bind(hostname, userId).first<ManagedSubdomain>();
  const existing = await read();
  if (!existing) throw new DnsOperationError(404, "Subdomain not found");

  return withDnsLease(db, existing.id, async (token) => {
    const subdomain = await read();
    if (!subdomain) throw new DnsOperationError(404, "Subdomain not found");
    await assertNoSubdomainDnsChange(db, subdomain.id);
    assertManaged(subdomain);
    const { results: records } = await db.prepare(`
      SELECT d.*, s.name AS owning_name, s.domain, s.dns_mode, s.status AS subdomain_status, r.zone_id
      FROM dns_records d JOIN subdomains s ON s.id = d.subdomain_id
      JOIN root_domains r ON r.domain = s.domain
      WHERE s.id = ? AND d.type = ? AND d.name IN (s.name, s.full_domain) LIMIT 2
    `).bind(subdomain.id, type).all<ManagedRecord>();
    if (records.length > 1) throw new DnsOperationError(409, "DDNS requires a single address record of this type");
    const record = records[0];
    if (!record) {
      await createRecordUnderLease(db, provider, subdomain, token, { type, content, ttl: 1 }, maxRecords);
      return { subdomainId: subdomain.id, changed: true };
    }
    if (!record.cloudflare_id && record.status === "PENDING" && record.content === content) {
      await createRecordUnderLease(db, provider, subdomain, token, { type, content, ttl: record.ttl,
        proxied: Boolean(record.proxied) }, maxRecords);
      return { subdomainId: subdomain.id, changed: true };
    }
    const { changed } = await updateRecordUnderLease(db, provider, record, subdomain.full_domain, token, { content });
    return { subdomainId: subdomain.id, changed };
  });
}


export async function removeManagedRecord(db: D1Database, provider: ManagedDnsProvider, userId: string, id: string) {
  return withManagedRecord(db, userId, id, async (record, name, token) => {
    const remote = await getVerifiedRecord(db, provider, record, name);
    if (remote && !await provider.delete(record.zone_id, remote.id)) {
      throw new DnsOperationError(502, "DNS provider did not confirm record removal");
    }
    const [result] = await db.batch([
      db.prepare(`DELETE FROM dns_records WHERE id = ? AND ${leaseCondition}`)
        .bind(id, record.subdomain_id, token),
      db.prepare(`
        UPDATE subdomains SET cloudflare_id = NULL, target = NULL, proxied = 0,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND cloudflare_id = ? AND ${leaseCondition}
      `).bind(record.subdomain_id, record.cloudflare_id, record.subdomain_id, token),
    ]);
    if (!result.meta.changes) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
    return { id, type: record.type, name, subdomainId: record.subdomain_id };
  });
}
