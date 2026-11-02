import { z } from "zod";
import { checkUnique, insert, runImportCli, sqlLiteral } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const domain = text.min(1).max(253);
const schema = z.object({
  custom_domains: z.array(z.object({
    id, user_id: id, subdomain_id: id.nullish(), domain, verification_token: text.min(1),
    verification_status: z.enum(["PENDING", "VERIFIED", "FAILED"]), ssl_status: z.enum(["PENDING", "ACTIVE", "FAILED"]),
    created_at: date, updated_at: date,
  })).default([]),
  certificates: z.array(z.object({
    id, cert_id: text.regex(/^CERT-[a-z0-9-]{1,63}-[a-f0-9]{8,32}$/i), owner_name: text, owner_email: text.nullish(),
    subdomain_id: id, subdomain_name: text, domain, full_domain: domain, target: text.nullish(),
    status: text, dns_mode: text, signature: text.regex(/^[a-f0-9]{64}$/i),
    issued_at: date, created_at: date,
  })).default([]),
});

export function prepareCustomDomainImport(input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error("Invalid custom domain export fields: " + result.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { custom_domains, certificates } = result.data;
  checkUnique(custom_domains, (row) => row.id, "custom domain IDs");
  checkUnique(custom_domains, (row) => JSON.stringify([row.user_id, row.domain.toLowerCase()]), "custom domain owner claims");
  checkUnique(custom_domains.filter((row) => row.verification_status === "VERIFIED"),
    (row) => row.domain.toLowerCase(), "verified domains");
  checkUnique(certificates, (row) => row.id, "certificate IDs");
  checkUnique(certificates, (row) => row.cert_id, "certificate numbers");

  return {
    counts: { custom_domains: custom_domains.length, legacy_certificates: certificates.length },
    statements: [
      ...custom_domains.map(({ domain, subdomain_id, ...rest }) => {
        const linked = subdomain_id == null ? sqlLiteral(domain) : `
          CASE WHEN EXISTS (SELECT 1 FROM subdomains WHERE id = ${sqlLiteral(subdomain_id)} AND user_id = ${sqlLiteral(rest.user_id)})
          THEN ${sqlLiteral(domain)} ELSE NULL END`;
        const values = { subdomain_id, ...rest };
        return `INSERT INTO custom_domains (domain, ${Object.keys(values).join(", ")})
          VALUES (${linked}, ${Object.values(values).map(sqlLiteral).join(", ")})`;
      }),
      ...certificates.map((row) => insert("legacy_certificates", row)),
    ],
  };
}

await runImportCli(import.meta.url, prepareCustomDomainImport);
