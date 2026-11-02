import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const optionalText = text.nullish().transform((value) => value || null);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const label = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const domain = z.string().trim().toLowerCase().max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/);
const recordType = z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA", "NS"]);
const fields = z.object({
  subdomains: z.array(z.object({
    id, user_id: id, domain, name: label, full_domain: domain.nullish(), target: optionalText,
    type: recordType.default("CNAME"),
    status: z.enum(["ACTIVE", "SUSPENDED", "PENDING", "FAILED", "INACTIVE"]),
    proxied: z.boolean(), cloudflare_id: optionalText, ssl_status: optionalText, dns_status: optionalText,
    dns_mode: z.enum(["STANDARD", "DELEGATED"]).default("STANDARD"),
    nameservers: z.union([z.array(domain), text]).nullish(),
    is_favorite: z.boolean().default(false), created_at: date, updated_at: date.optional(),
  })),
  dns_records: z.array(z.object({
    id, subdomain_id: id, type: recordType, name: text.min(1).max(254), content: text,
    ttl: z.number().int().min(1), proxied: z.boolean(), priority: z.number().int().min(0).max(65535).nullish(),
    status: z.enum(["ACTIVE", "PENDING", "FAILED"]), cloudflare_id: optionalText,
    created_at: date, updated_at: date.optional(),
  })),
  reserved_names: z.array(z.object({ id, name: label })).default([]),
  activities: z.array(z.object({
    id, type: text.min(1), description: text, user_id: id.nullish(), subdomain_id: id.nullish(),
    ip: optionalText, user_agent: optionalText, metadata: z.json().nullish(), created_at: date,
  })).default([]),
});

function legacyNameservers(value) {
  if (value == null) return [];
  try {
    return z.array(domain).parse(typeof value === "string" ? JSON.parse(value) : value);
  } catch {
    throw new Error("Legacy delegated nameservers are not a valid DNS name array");
  }
}

export function prepareDnsImport(input) {
  const parsed = fields.safeParse(input);
  if (!parsed.success) throw new Error("Invalid DNS export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  const { subdomains, dns_records, reserved_names, activities } = parsed.data;
  checkUnique(subdomains, (row) => row.id, "subdomain IDs");
  checkUnique(subdomains, (row) => `${row.name}.${row.domain}`, "subdomains");
  checkUnique(dns_records, (row) => row.id, "DNS record IDs");
  checkUnique(reserved_names, (row) => row.name, "reserved names");
  checkUnique(activities, (row) => row.id, "activity IDs");
  const bySubdomain = new Map(subdomains.map((row) => [row.id, new Set()]));
  for (const record of dns_records) {
    const records = bySubdomain.get(record.subdomain_id);
    if (!records) throw new Error("DNS records reference an absent subdomain");
    if (record.type === "NS") records.add(record.content.toLowerCase().replace(/\.$/, ""));
  }

  const subdomainSql = subdomains.map(({ full_domain, nameservers, updated_at, ...row }) => {
    if (full_domain && full_domain !== `${row.name}.${row.domain}`) {
      throw new Error("A source full_domain differs from its registration");
    }
    if (legacyNameservers(nameservers).some((server) => !bySubdomain.get(row.id).has(server))) {
      throw new Error("An exported nameserver is missing its source DNS record");
    }
    return insert("subdomains", { ...row, updated_at: updated_at ?? row.created_at });
  });
  return {
    counts: {
      subdomains: subdomains.length, dns_records: dns_records.length,
      reserved_names: reserved_names.length, activities: activities.length,
    },
    statements: [
      ...subdomainSql,
      ...dns_records.map(({ updated_at, ...row }) => insert("dns_records", { ...row, updated_at: updated_at ?? row.created_at })),
      ...reserved_names.map((row) => insert("reserved_names", row)),
      ...activities.map(({ metadata, ...row }) => insert("activities", { ...row, metadata: JSON.stringify(metadata ?? {}) })),
    ],
  };
}

await runImportCli(import.meta.url, prepareDnsImport);
