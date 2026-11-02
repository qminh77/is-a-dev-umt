import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { verifyCertificateSignature, type CertificatePayload } from "@/lib/certificates";

export async function GET(req: NextRequest) {
  const certId = req.nextUrl.searchParams.get("cert");
  if (!certId || !/^CERT-[a-z0-9-]{1,63}-[a-f0-9]{8,32}$/i.test(certId)) {
    return NextResponse.json({ error: "A valid certificate number is required" }, { status: 400 });
  }

  try {
    const db = getD1();
    const row = await db.prepare(`
      SELECT payload, signature FROM ownership_certificates WHERE cert_id = ? AND state = 'READY'
    `).bind(certId).first<{ payload: string; signature: string }>();

    if (row) {
      const secret = process.env.CERTIFICATE_SIGNING_KEY;
      if (!secret) return NextResponse.json({ error: "Certificate verification is unavailable" }, { status: 503 });
      const valid = await verifyCertificateSignature(row.payload, row.signature, secret);
      const { certId, ownerName, subdomain, domain, fullDomain, target, status, dnsMode, issuedAt } =
        JSON.parse(row.payload) as CertificatePayload;
      return NextResponse.json({
        valid,
        certificate: { certId, ownerName, ownerEmail: null, subdomain, domain, fullDomain, target, status, dnsMode, issuedAt },
      }, { headers: { "Cache-Control": "no-store" } });
    }

    const legacy = await db.prepare(`
      SELECT cert_id, owner_name, subdomain_name, domain, full_domain, target,
        status, dns_mode, subdomain_id, issued_at, signature
      FROM legacy_certificates WHERE cert_id = ?
    `).bind(certId).first<{
      cert_id: string; owner_name: string; subdomain_name: string; domain: string;
      full_domain: string; target: string | null; status: string; dns_mode: string;
      subdomain_id: string; issued_at: string; signature: string;
    }>();
    if (legacy) {
      const secret = process.env.LEGACY_CERTIFICATE_SIGNING_KEY;
      const legacyIssuer = process.env.LEGACY_CERTIFICATE_ISSUER;
      if (!secret || !legacyIssuer) {
        return NextResponse.json({ error: "Certificate verification is unavailable" }, { status: 503 });
      }
      const payload = {
        subdomain: legacy.subdomain_name,
        domain: legacy.domain,
        fullDomain: legacy.full_domain,
        target: legacy.target,
        status: legacy.status,
        dnsMode: legacy.dns_mode,
        ownerId: legacy.subdomain_id,
        issuedAt: new Date(legacy.issued_at).toISOString(),
        issuer: legacyIssuer,
      };
      const valid = await verifyCertificateSignature(JSON.stringify(payload), legacy.signature, secret);
      const { subdomain, domain, fullDomain, target, status, dnsMode, issuedAt } = payload;
      return NextResponse.json({
        valid,
        certificate: {
          certId: legacy.cert_id, ownerName: legacy.owner_name, ownerEmail: null,
          subdomain, domain, fullDomain, target, status, dnsMode, issuedAt,
        },
      }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  } catch {
    console.error("Certificate verification failed");
    return NextResponse.json({ error: "Certificate verification is unavailable" }, { status: 503 });
  }
}
