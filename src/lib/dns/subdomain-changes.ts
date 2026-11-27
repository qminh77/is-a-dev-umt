import { serializeSubdomain, type DnsRecordRow, type DnsType, type SubdomainRow } from "../db/dns-store.ts";
import { validateNameservers } from "../validate-nameservers.ts";
import { dnsLeaseCondition, DnsOperationError, extendDnsLease, withDnsLease } from "./lease.ts";
import { canonicalDnsName, recordMarker, type DnsBatchProvider, type DnsRecordData, type ProviderRecord } from "./provider-types.ts";
import { qualifyRecordName } from "./record-name.ts";
import { confirmsRecordData, equivalentDnsContent, normalizeDnsRecord } from "./record-values.ts";

type ZoneSubdomain = SubdomainRow & { zone_id: string };
export type SubdomainPatch = {
  dnsMode?: SubdomainRow["dns_mode"];
  target?: string;
  type?: Exclude<DnsType, "NS">;
  proxied?: boolean;
  priority?: number;
  nameservers?: string[];
};

type Change = { kind: "DOMAIN" } | { kind: "RECORD"; ids: string[] } | { kind: "EDIT"; patch: SubdomainPatch };
type PlannedRecord = { localId: string; data: DnsRecordData };
type PlannedPatch = PlannedRecord & { providerId: string };
type Plan = {
  kind: Change["kind"];
  zone: string;
  removes: string[];
  includeLegacyPrimary: boolean;
  posts: PlannedRecord[];
  patches?: PlannedPatch[];
  mode?: SubdomainRow["dns_mode"];
};

const PROVIDER_BATCH_LIMIT = 200;
const receiptSeconds = 86_400;
const PROVIDER_ID = /^[a-f0-9]{32}$/i;

function readSubdomain(db: D1Database, owner: string, id: string) {
  return db.prepare(`
    SELECT s.*, r.zone_id FROM subdomains s JOIN root_domains r ON r.domain = s.domain
    WHERE s.id = ? AND s.user_id = ?
  `).bind(id, owner).first<ZoneSubdomain>();
}

function publicSubdomain({ zone_id: _zone, ...subdomain }: ZoneSubdomain, records: DnsRecordRow[]) {
  void _zone;
  return serializeSubdomain(subdomain, records);
}

function draftPlan(sub: ZoneSubdomain, rows: DnsRecordRow[], change: Change): Plan | null {
  const primary = rows.find((row) => sub.cloudflare_id && row.cloudflare_id === sub.cloudflare_id);
  const base = { kind: change.kind, zone: sub.zone_id, includeLegacyPrimary: false, posts: [] };

  if (change.kind === "DOMAIN") {
    return { ...base, removes: rows.map((row) => row.id), includeLegacyPrimary: Boolean(sub.cloudflare_id && !primary) };
  }
  if (change.kind === "RECORD") {
    if (sub.dns_mode !== "STANDARD" || sub.status !== "ACTIVE") {
      throw new DnsOperationError(409, "DNS records require an active managed subdomain");
    }
    const selected = rows.filter((row) => change.ids.includes(row.id));
    if (selected.length !== change.ids.length) throw new DnsOperationError(404, "Some records not found");
    if (selected.some((row) => row.type === "NS")) {
      throw new DnsOperationError(409, "Use delegated mode settings to change nameservers");
    }
    return { ...base, removes: change.ids };
  }

  if (sub.status !== "ACTIVE") throw new DnsOperationError(409, "Only active subdomains can be edited");
  const { patch } = change;
  const mode = patch.dnsMode ?? sub.dns_mode;
  const switching = mode !== sub.dns_mode;
  let desired: DnsRecordData[];
  if (mode === "DELEGATED") {
    if (!patch.nameservers && !switching && patch.dnsMode) return null;
    const validated = validateNameservers(patch.nameservers);
    if (!validated.ok) throw new DnsOperationError(400, validated.error);
    const oldNameservers = rows.filter((row) => row.type === "NS").map((row) => row.content.toLowerCase());
    if (!switching && oldNameservers.length === validated.nameservers.length &&
        validated.nameservers.every((nameserver) => oldNameservers.includes(nameserver))) return null;
    desired = validated.nameservers.map((content) => ({ type: "NS", name: sub.full_domain, content, ttl: 3600 }));
  } else {
    if (patch.nameservers) throw new DnsOperationError(400, "Nameservers require delegated mode");
    const content = patch.target ?? sub.target;
    if (!content) throw new DnsOperationError(400, "Target is required for managed DNS");
    const type = patch.type ?? (sub.type === "NS" ? "CNAME" : sub.type);
    const value = normalizeDnsRecord({ type, name: sub.full_domain, content,
      ttl: primary?.ttl ?? 1, proxied: patch.proxied ?? Boolean(sub.proxied), priority: patch.priority ?? primary?.priority ?? undefined });
    if (!switching && primary?.status === "ACTIVE" && primary.type === type && primary.content === value.content &&
        Boolean(primary.proxied) === Boolean(value.proxied) && primary.priority === (value.priority ?? null)) return null;
    if (!switching && primary?.type === type && primary.cloudflare_id && primary.status === "ACTIVE") {
      return { ...base, mode, removes: [],
        patches: [{ localId: primary.id, providerId: primary.cloudflare_id, data: value }] };
    }
    desired = [value];
  }

  const removes = switching || mode === "DELEGATED" ? rows.map((row) => row.id) : primary ? [primary.id] : [];
  const posts = desired.map((data) => {
    const localId = crypto.randomUUID();
    return { localId, data: { ...data, comment: recordMarker(localId) } };
  });
  return { ...base, removes, posts, mode, includeLegacyPrimary: Boolean(sub.cloudflare_id && !primary) };
}

interface StoredReference {
  localId?: string;
  providerId?: string;
  type: DnsType;
  name: string;
  content: string | null;
}

function getReferences(sub: ZoneSubdomain, rows: DnsRecordRow[], plan: Plan) {
  const targets = new Set([...plan.removes, ...(plan.patches ?? []).map(({ localId }) => localId)]);
  const references = rows.filter((row) => targets.has(row.id)).map((row): StoredReference => {
    const name = qualifyRecordName(row.name, sub.name, sub.domain);
    if (!name) throw new DnsOperationError(409, "A DNS record name needs administrator reconciliation");
    return { localId: row.id, providerId: row.cloudflare_id || undefined, type: row.type, name, content: row.content };
  });
  if (targets.size !== references.length) throw new DnsOperationError(409, "DNS records changed during synchronization");
  if (plan.includeLegacyPrimary) {
    references.push({ providerId: sub.cloudflare_id ?? undefined, name: sub.full_domain, type: sub.type, content: sub.target });
  }
  return references;
}

async function verifyProviderReferences(db: D1Database, sub: ZoneSubdomain, refs: StoredReference[]) {
  const ids = refs.flatMap((ref) => ref.providerId ? [ref.providerId] : []);
  if (ids.length !== new Set(ids).size || ids.some((id) => !PROVIDER_ID.test(id))) {
    throw new DnsOperationError(409, "DNS provider identifiers need administrator reconciliation");
  }
  if (!ids.length) return;
  const clash = await db.prepare(`
    WITH requested AS (SELECT value AS id FROM json_each(?))
    SELECT 1 FROM requested CROSS JOIN dns_records d ON d.cloudflare_id = requested.id
    WHERE d.subdomain_id <> ?
    UNION ALL
    SELECT 1 FROM requested CROSS JOIN subdomains s ON s.cloudflare_id = requested.id
    WHERE s.id <> ? LIMIT 1
  `).bind(JSON.stringify(ids), sub.id, sub.id).first();
  if (clash) throw new DnsOperationError(409, "DNS provider identifiers need administrator reconciliation");
}

function indexProviderRecords(sub: ZoneSubdomain, found: ProviderRecord[]) {
  const byId = new Map<string, ProviderRecord>();
  const byMarker = new Map<string, ProviderRecord>();
  const byName = new Map<string, ProviderRecord[]>();
  for (const record of found) {
    const name = canonicalDnsName(record.name);
    if ((name !== sub.full_domain && !name.endsWith(`.${sub.full_domain}`)) ||
        !PROVIDER_ID.test(record.id) || byId.has(record.id)) {
      throw new DnsOperationError(502, "DNS provider returned an invalid subtree");
    }
    byId.set(record.id, record);
    const atName = byName.get(name) ?? [];
    atName.push(record);
    byName.set(name, atName);
    if (record.comment?.startsWith(recordMarker(""))) {
      if (byMarker.has(record.comment)) throw new DnsOperationError(502, "DNS provider returned conflicting record comments");
      byMarker.set(record.comment, record);
    }
  }
  return { byId, byMarker, byName };
}

function confirmPosts(expected: PlannedRecord[], found: ProviderRecord[], ids: Map<string, string>) {
  const used = new Set(ids.values());
  for (const record of found) {
    const planned = expected.find(({ data }) => data.comment === record.comment);
    if (!planned || ids.has(planned.localId) || used.has(record.id) || !PROVIDER_ID.test(record.id) ||
        !confirmsRecordData(planned.data, record)) {
      throw new DnsOperationError(502, "DNS provider did not confirm the planned records");
    }
    ids.set(planned.localId, record.id);
    used.add(record.id);
  }
}

async function applyChanges(db: D1Database, provider: DnsBatchProvider, sub: ZoneSubdomain,
  rows: DnsRecordRow[], plan: Plan, token: string, persistPlan: () => Promise<void>) {
  const references = getReferences(sub, rows, plan);
  await verifyProviderReferences(db, sub, references);

  const found = await provider.listSubtree(plan.zone, sub.full_domain);
  const { byId, byMarker, byName } = indexProviderRecords(sub, found);
  const removals: ProviderRecord[] = [];
  const patches = plan.patches ?? [];
  const patchesById = new Map(patches.map((patch) => [patch.providerId, patch]));
  const pendingPatches: PlannedPatch[] = [];
  const providerIds = new Map<string, string>();
  for (const ref of references) {
    const comment = ref.localId ? recordMarker(ref.localId) : undefined;
    const marked = comment ? byMarker.get(comment) : undefined;
    const record = ref.providerId ? byId.get(ref.providerId) : marked;
    if (!record) {
      if (ref.providerId && patchesById.has(ref.providerId)) {
        throw new DnsOperationError(409, "The DNS provider record to edit is missing");
      }
      // Without a reliable identifier, a matching live record requires manual reconciliation.
      if (marked || (!ref.providerId && byName.get(ref.name)?.some((candidate) =>
        candidate.type === ref.type && typeof candidate.content === "string" && ref.content !== null &&
        equivalentDnsContent(ref.type, ref.content, candidate.content)
      ))) {
        throw new DnsOperationError(409, "A live DNS record has no verified registration identifier");
      }
      continue;
    }
    if (record.type !== ref.type || canonicalDnsName(record.name) !== ref.name ||
        (record.comment?.startsWith(recordMarker("")) && record.comment !== comment)) {
      throw new DnsOperationError(409, "DNS provider record does not match this registration");
    }
    const patch = patchesById.get(record.id);
    if (!patch) removals.push(record);
    else if (confirmsRecordData(patch.data, record)) providerIds.set(patch.localId, record.id);
    else pendingPatches.push(patch);
  }
  const foundPosts = plan.posts.flatMap(({ data }) => {
    const record = data.comment && byMarker.get(data.comment);
    return record ? [record] : [];
  });
  confirmPosts(plan.posts, foundPosts, providerIds);
  if (plan.mode && plan.mode !== sub.dns_mode) {
    const knownIds = new Set([...removals.map(({ id }) => id), ...providerIds.values()]);
    if (found.some(({ id }) => !knownIds.has(id))) {
      throw new DnsOperationError(409, "Untracked provider records must be reconciled before changing DNS mode");
    }
  }
  const missing = plan.posts.filter(({ localId }) => !providerIds.has(localId));
  const apex = sub.full_domain;
  // When replacing an apex record, keep it in the final provider batch with the replacement.
  const orderedIds = [
    ...removals.filter(({ name }) => canonicalDnsName(name) !== apex),
    ...removals.filter(({ name }) => canonicalDnsName(name) === apex),
  ].map(({ id }) => id);
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw new DnsOperationError(409, "DNS provider identifiers need administrator reconciliation");
  }
  await persistPlan();
  const batch = async (deletes: string[], posts: PlannedRecord[], patches: PlannedPatch[] = []) => {
    await extendDnsLease(db, sub.id, token);
    const result = await provider.applyBatch(plan.zone, {
      deletes, posts: posts.map(({ data }) => data),
      ...(patches.length ? { patches: patches.map(({ providerId, data }) => ({ id: providerId, ...data })) } : {}),
    });
    const deleted = new Set(result.deleted);
    if (deleted.size !== deletes.length || deletes.some((id) => !deleted.has(id))) {
      throw new DnsOperationError(502, "DNS provider did not confirm every deletion");
    }
    confirmPosts(posts, result.created, providerIds);
    const patchResults = new Map((result.patched ?? []).map((record) => [record.id, record]));
    for (const { localId, providerId, data } of patches) {
      const confirmed = patchResults.get(providerId);
      if (!confirmed || !confirmsRecordData(data, confirmed)) {
        throw new DnsOperationError(502, "DNS provider did not confirm every update");
      }
      providerIds.set(localId, providerId);
    }
    if (posts.some(({ localId }) => !providerIds.has(localId))) {
      throw new DnsOperationError(502, "DNS provider did not confirm every creation");
    }
  };
  const additions = missing.length + pendingPatches.length;
  while (orderedIds.length + additions > PROVIDER_BATCH_LIMIT) {
    const extra = orderedIds.length + additions - PROVIDER_BATCH_LIMIT;
    await batch(orderedIds.splice(0, Math.min(PROVIDER_BATCH_LIMIT, extra)), []);
  }
  if (orderedIds.length || additions) await batch(orderedIds, missing, pendingPatches);
  return providerIds;
}

async function finalize(db: D1Database, sub: ZoneSubdomain, plan: Plan, ids: Map<string, string>, token: string) {
  const id = sub.id;
  const expires = Math.floor(Date.now() / 1000) + receiptSeconds;
  const removedJson = JSON.stringify(plan.removes);
  const mutations: ReturnType<D1Database["prepare"]>[] = [];
  if (plan.kind !== "EDIT") {
    const resourceIds = plan.kind === "DOMAIN" ? JSON.stringify([id]) : removedJson;
    mutations.push(db.prepare(`
      INSERT INTO dns_deletion_receipts(user_id, kind, resource_id, expires_at)
      SELECT ?, ?, value, ? FROM json_each(?) WHERE ${dnsLeaseCondition}
      ON CONFLICT(user_id, kind, resource_id) DO UPDATE SET expires_at = excluded.expires_at
    `).bind(sub.user_id, plan.kind, expires, resourceIds, id, token));
  }
  const primaryRemoved = plan.kind === "RECORD" && sub.cloudflare_id ? db.prepare(`
    UPDATE subdomains SET target = NULL, cloudflare_id = NULL, proxied = 0,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND ${dnsLeaseCondition} AND EXISTS (
      SELECT 1 FROM dns_records WHERE subdomain_id = ? AND cloudflare_id = ?
      AND id IN (SELECT value FROM json_each(?))
    )
  `).bind(id, id, token, id, sub.cloudflare_id, removedJson) : null;
  if (primaryRemoved) mutations.push(primaryRemoved);

  mutations.push(db.prepare(`
    DELETE FROM dns_records WHERE subdomain_id = ? AND id IN (SELECT value FROM json_each(?)) AND ${dnsLeaseCondition}
  `).bind(id, removedJson, id, token));
  if (plan.kind === "DOMAIN") {
    mutations.push(db.prepare(`DELETE FROM subdomains WHERE id = ? AND ${dnsLeaseCondition} RETURNING id`).bind(id, id, token));
  } else {
    for (const { localId, data } of plan.posts) {
      mutations.push(db.prepare(`
        INSERT INTO dns_records(id, subdomain_id, type, name, content, ttl, proxied, priority, status, cloudflare_id)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ? WHERE ${dnsLeaseCondition}
      `).bind(localId, id, data.type, data.name, data.content, data.ttl, data.proxied ? 1 : 0, data.priority ?? null,
        ids.get(localId), id, token));
    }
    for (const { localId, data, providerId } of plan.patches ?? []) {
      mutations.push(db.prepare(`
        UPDATE dns_records SET name = ?, content = ?, ttl = ?, proxied = ?, priority = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND subdomain_id = ? AND cloudflare_id = ? AND ${dnsLeaseCondition}
      `).bind(data.name, data.content, data.ttl, data.proxied ? 1 : 0, data.priority ?? null,
        localId, id, providerId, id, token));
    }
    if (plan.kind === "EDIT") {
      const primary = plan.patches?.[0] ?? plan.posts[0];
      const isStandard = plan.mode === "STANDARD";
      mutations.push(db.prepare(`
        UPDATE subdomains SET dns_mode = ?, target = ?, type = ?, proxied = ?, cloudflare_id = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND ${dnsLeaseCondition}
      `).bind(plan.mode, isStandard ? primary.data.content : null, primary.data.type, primary.data.proxied ? 1 : 0,
        isStandard ? ids.get(primary.localId) : null, id, id, token));
    }
    mutations.push(db.prepare(`DELETE FROM subdomain_dns_changes WHERE subdomain_id = ? AND ${dnsLeaseCondition} RETURNING subdomain_id`)
      .bind(id, id, token));
  }
  const result = await db.batch(mutations);
  if (!result.at(-1)?.results[0]) {
    throw new DnsOperationError(503, "DNS change is awaiting synchronization");
  }
}

async function changeSubdomain(db: D1Database, provider: DnsBatchProvider, owner: string, id: string, change: Change) {
  return withDnsLease(db, id, async (token) => {
    const sub = await readSubdomain(db, owner, id);
    if (!sub) throw new DnsOperationError(404, "Subdomain not found");
    if (!PROVIDER_ID.test(sub.zone_id)) throw new DnsOperationError(503, "DNS zone is unavailable");
    const { results: rows } = await db.prepare("SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY created_at, id")
      .bind(id).all<DnsRecordRow>();
    const request = JSON.stringify(change);
    const existing = await db.prepare("SELECT request, plan FROM subdomain_dns_changes WHERE subdomain_id = ?")
      .bind(id).first<{ request: string; plan: string }>();
    if (existing && existing.request !== request) {
      throw new DnsOperationError(409, "Retry the pending DNS change before submitting a different change");
    }

    const plan = existing ? JSON.parse(existing.plan) as Plan : draftPlan(sub, rows, change);
    if (!plan) return publicSubdomain(sub, rows);
    if (plan.zone !== sub.zone_id) throw new DnsOperationError(409, "The DNS zone changed during synchronization");
    if (!existing && plan.kind === "EDIT") {
      const removed = new Set(plan.removes);
      const collision = rows.some((row) => !removed.has(row.id) && [...plan.posts, ...(plan.patches ?? [])].some(({ localId, data }) =>
        row.id !== localId &&
        row.type === data.type && qualifyRecordName(row.name, sub.name, sub.domain) === data.name &&
        equivalentDnsContent(data.type, data.content, row.content)
      ));
      if (collision) throw new DnsOperationError(409, "This DNS record already exists");
      const priorUpdate = await db.prepare(`
        SELECT 1 FROM dns_record_updates WHERE record_id IN (SELECT value FROM json_each(?)) LIMIT 1
      `).bind(JSON.stringify([...plan.removes, ...(plan.patches ?? []).map(({ localId }) => localId)])).first();
      if (priorUpdate) {
        throw new DnsOperationError(409, "Retry the pending DNS record update before editing this subdomain");
      }
    }
    const persistPlan = async () => {
      if (existing) return;
      const saved = await db.prepare(`
        INSERT INTO subdomain_dns_changes (subdomain_id, request, plan)
        SELECT ?, ?, ? WHERE ${dnsLeaseCondition}
      `).bind(id, request, JSON.stringify(plan), id, token).run();
      if (saved.meta.changes !== 1) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
    };

    const ids = await applyChanges(db, provider, sub, rows, plan, token, persistPlan);
    await finalize(db, sub, plan, ids, token);
    if (change.kind !== "EDIT") return publicSubdomain(sub, rows);
    const updated = await readSubdomain(db, owner, id);
    const records = await db.prepare("SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY created_at, id")
      .bind(id).all<DnsRecordRow>();
    if (!updated) throw new DnsOperationError(503, "DNS change is awaiting synchronization");
    return publicSubdomain(updated, records.results);
  });
}

export async function editSubdomain(db: D1Database, provider: DnsBatchProvider, owner: string, id: string, patch: SubdomainPatch) {
  if (!await readSubdomain(db, owner, id)) throw new DnsOperationError(404, "Subdomain not found");
  return changeSubdomain(db, provider, owner, id, { kind: "EDIT", patch });
}

export async function removeSubdomain(db: D1Database, provider: DnsBatchProvider, owner: string, id: string) {
  if (await readSubdomain(db, owner, id)) return changeSubdomain(db, provider, owner, id, { kind: "DOMAIN" });
  const receipt = await db.prepare(`
    SELECT 1 FROM dns_deletion_receipts WHERE user_id = ? AND kind = 'DOMAIN' AND resource_id = ?
      AND expires_at > unixepoch()
  `).bind(owner, id).first();
  if (!receipt) throw new DnsOperationError(404, "Subdomain not found");
  return null;
}

export async function removeDnsSelection(db: D1Database, provider: DnsBatchProvider, owner: string,
  kind: "DOMAIN" | "RECORD", ids: string[]) {
  const current = kind === "DOMAIN" ?
    "SELECT s.id, s.id AS subdomain_id FROM subdomains s JOIN requested ON requested.id = s.id WHERE s.user_id = ?1" :
    `SELECT d.id, d.subdomain_id FROM dns_records d JOIN requested ON requested.id = d.id
     JOIN subdomains s ON s.id = d.subdomain_id WHERE s.user_id = ?1`;
  const { results } = await db.prepare(`
    WITH requested AS (SELECT value AS id FROM json_each(?3))
    ${current}
    UNION ALL
    SELECT r.resource_id, NULL FROM dns_deletion_receipts r JOIN requested ON requested.id = r.resource_id
    WHERE r.user_id = ?1 AND r.kind = ?2 AND r.expires_at > unixepoch()
  `).bind(owner, kind, JSON.stringify(ids)).all<{ id: string; subdomain_id: string | null }>();
  const known = new Set(results.map(({ id }) => id));
  const missing = ids.filter((id) => !known.has(id));
  const completed: string[] = [];
  if (missing.length) return { deleted: completed, completed, missing, failed: undefined };

  const groups = new Map<string, string[]>();
  const deleted = new Set<string>();
  for (const { id, subdomain_id } of results) {
    if (!subdomain_id) {
      deleted.add(id);
      continue;
    }
    const group = groups.get(subdomain_id) ?? [];
    group.push(id);
    groups.set(subdomain_id, group);
  }
  for (const [subdomainId, group] of groups) {
    try {
      await changeSubdomain(db, provider, owner, subdomainId, kind === "DOMAIN"
        ? { kind: "DOMAIN" }
        : { kind: "RECORD", ids: group.sort() });
      completed.push(...group);
      for (const id of group) deleted.add(id);
    } catch (error) {
      return { deleted: [...deleted], completed, missing: [], failed: error };
    }
  }
  return { deleted: [...deleted], completed, missing: [], failed: undefined };
}

export async function resumeSubdomainDnsChange(db: D1Database, provider: DnsBatchProvider, owner: string, id: string) {
  const saved = await db.prepare(`
    SELECT c.request FROM subdomain_dns_changes c JOIN subdomains s ON s.id = c.subdomain_id
    WHERE s.id = ? AND s.user_id = ?
  `).bind(id, owner).first<string>("request");
  if (!saved) return;
  const change = JSON.parse(saved) as Change;
  if (change.kind !== "DOMAIN") await changeSubdomain(db, provider, owner, id, change);
}
