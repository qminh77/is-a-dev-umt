import "server-only";
import { brand } from "./brand";

export type CertificatePayload = {
  certId: string;
  ownerName: string;
  subdomain: string;
  domain: string;
  fullDomain: string;
  target: string | null;
  status: string;
  dnsMode: string;
  ownerId: string;
  issuedAt: string;
  issuer: typeof brand.name;
};

const encoder = new TextEncoder();

async function signingKey(secret: string) {
  return crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

export async function signCertificate(payload: CertificatePayload): Promise<string | null> {
  const secret = process.env.CERTIFICATE_SIGNING_KEY;
  if (!secret || encoder.encode(secret).length < 32) return null;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(JSON.stringify(payload)));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyCertificateSignature(payload: string, signature: string, secret: string) {
  const pairs = signature.match(/^[a-f0-9]{64}$/i)?.[0].match(/../g);
  if (!pairs) return false;
  return crypto.subtle.verify(
    "HMAC", await signingKey(secret),
    Uint8Array.from(pairs, (pair) => parseInt(pair, 16)), encoder.encode(payload),
  );
}

export function certificatePdfResponse(pdf: BodyInit, fullDomain: string) {
  const filename = `ownership-${fullDomain.replace(/[^a-z0-9.-]/gi, "_")}.pdf`;
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
