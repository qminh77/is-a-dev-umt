import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const nullable = text.nullish().transform((value) => value ?? null);
const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const optionalTimestamp = timestamp.nullish().transform((value) => value ?? null);
const schema = z.object({
  kyc_verifications: z.array(z.object({
    id, user_id: id, full_name: text, date_of_birth: z.iso.date(), address: text,
    phone: nullable, purpose: nullable, id_type: nullable, id_number: nullable,
    id_front_url: nullable, id_back_url: nullable,
    verification_status: z.enum(["pending", "verified", "rejected"]), rejection_reason: nullable,
    verified_at: optionalTimestamp, verified_by: id.nullish(), created_at: timestamp, updated_at: timestamp,
  })).default([]),
  abuse_flags: z.array(z.object({
    id, user_id: id, subdomain_name: text, target_domain: text,
    score: z.number().int().min(0), signals: z.array(z.json()),
    verdict: z.enum(["allow", "review_async", "review_sync", "block"]),
    review_status: z.enum(["pending", "approved", "rejected"]),
    reviewer_id: id.nullish(), review_note: nullable, llm_verdict: z.json().nullish(),
    created_at: timestamp, reviewed_at: optionalTimestamp,
  })).default([]),
});

export function prepareRegistrationReviewImport(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid registration review export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { kyc_verifications, abuse_flags } = parsed.data;
  checkUnique(kyc_verifications, (row) => row.id, "verification IDs");
  checkUnique(kyc_verifications, (row) => row.user_id, "verification owners");
  checkUnique(abuse_flags, (row) => row.id, "abuse flag IDs");
  return {
    counts: { kyc_verifications: kyc_verifications.length, abuse_flags: abuse_flags.length },
    statements: [
      ...kyc_verifications.map((row) => insert("kyc_verifications", row)),
      ...abuse_flags.map(({ signals, llm_verdict, ...row }) => insert("abuse_flags", {
        ...row, signals: JSON.stringify(signals), llm_verdict: llm_verdict == null ? null : JSON.stringify(llm_verdict),
      })),
    ],
  };
}

await runImportCli(import.meta.url, prepareRegistrationReviewImport);
