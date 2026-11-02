import type { CertificatePayload } from "../certificates";

type CertificateStorage = Pick<CloudflareEnv, "DB" | "STORAGE">;

export async function saveOwnershipCertificate(
  { DB, STORAGE }: CertificateStorage,
  payload: CertificatePayload, userId: string, signature: string, pdf: Uint8Array<ArrayBuffer>,
) {
  if (pdf.byteLength < 5 || pdf.byteLength > 262144 || new TextDecoder().decode(pdf.subarray(0, 5)) !== "%PDF-") {
    throw new Error("Invalid certificate PDF");
  }
  const key = `certificates/${crypto.randomUUID()}.pdf`;
  const pending = await DB.prepare(`
    INSERT INTO ownership_certificates (
      cert_id, user_id, subdomain_id, object_key, size_bytes, payload, signature, created_at
    ) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
    WHERE NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = ?2)
      AND EXISTS (SELECT 1 FROM subdomains WHERE id = ?3 AND user_id = ?2)
  `).bind(payload.certId, userId, payload.ownerId, key,
    pdf.byteLength, JSON.stringify(payload), signature, Math.floor(Date.now() / 1000)).run();
  if (!pending.meta.changes) throw new Error("The account cannot issue a certificate");

  try {
    await STORAGE.put(key, pdf, { httpMetadata: { contentType: "application/pdf" } });
    const result = await DB.prepare(`
      UPDATE ownership_certificates SET state = 'READY' WHERE cert_id = ? AND state = 'PENDING'
    `).bind(payload.certId).run();
    if (result.meta.changes !== 1) throw new Error("Certificate persistence was not confirmed");
  } catch (error) {
    const stored = await DB.prepare("SELECT state FROM ownership_certificates WHERE cert_id = ?")
      .bind(payload.certId).first<{ state: string }>().catch(() => undefined);
    if (stored?.state === "READY") return;
    if (stored?.state === "PENDING") {
      try {
        await STORAGE.delete(key);
        await DB.prepare("DELETE FROM ownership_certificates WHERE cert_id = ? AND state = 'PENDING'")
          .bind(payload.certId).run();
      } catch {
        console.error("Certificate cleanup needs retry");
      }
    }
    throw error;
  }
}

export async function getOwnershipCertificatePdf(
  { DB, STORAGE }: CertificateStorage, certId: string, subdomainId: string, userId: string,
) {
  const row = await DB.prepare(`
    SELECT json_extract(payload, '$.fullDomain') AS full_domain, object_key, size_bytes FROM ownership_certificates
    WHERE cert_id = ? AND subdomain_id = ? AND user_id = ? AND state = 'READY'
  `).bind(certId, subdomainId, userId)
    .first<{ full_domain: string; object_key: string; size_bytes: number }>();
  if (!row) return null;

  const pdf = await STORAGE.get(row.object_key);
  if (!pdf || pdf.size !== row.size_bytes || pdf.httpMetadata?.contentType !== "application/pdf") {
    throw new Error("Certificate file is unavailable");
  }
  return { pdf: await pdf.arrayBuffer(), fullDomain: row.full_domain };
}

export async function cleanPendingCertificates(
  { DB, STORAGE }: CertificateStorage, now = Math.floor(Date.now() / 1000),
) {
  const { results } = await DB.prepare(`
    SELECT cert_id, object_key FROM ownership_certificates
    WHERE state = 'PENDING' AND created_at <= ? ORDER BY created_at LIMIT 50
  `).bind(now - 3600).all<{ cert_id: string; object_key: string }>();
  if (!results.length) return;

  await STORAGE.delete(results.map(({ object_key }) => object_key));
  await DB.batch(results.map(({ cert_id }) =>
    DB.prepare("DELETE FROM ownership_certificates WHERE cert_id = ? AND state = 'PENDING'").bind(cert_id),
  ));
}
