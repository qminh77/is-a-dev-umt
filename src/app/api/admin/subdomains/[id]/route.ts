import { requestIp } from "@/lib/security/request-ip";
import { NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { createDnsBatchProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { readAdminSubdomains } from "@/lib/db/admin-dns";
import { assertNoSubdomainDnsChange, dnsLeaseCondition, DnsOperationError, withDnsLease } from "@/lib/dns/lease";
import { dnsErrorResponse } from "@/lib/dns/route-error";
import { removeSubdomain } from "@/lib/dns/subdomain-changes";

const statusPatch = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "PENDING"]),
  domain: z.string().trim().toLowerCase().min(1).max(253).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const body = statusPatch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid status change" }, { status: 400 });

  const { id } = await params;
  const db = getD1();
  try {
    const current = await db.prepare("SELECT id, domain FROM subdomains WHERE id = ?").bind(id).first<{ id: string; domain: string }>();
    if (!current) return NextResponse.json({ error: "Subdomain not found" }, { status: 404 });
    if (body.data.domain && body.data.domain !== current.domain) {
      return NextResponse.json({ error: "Changing the root domain requires a DNS migration" }, { status: 409 });
    }
    const status = body.data.status;
    await withDnsLease(db, id, async (token) => {
      await assertNoSubdomainDnsChange(db, id);
      const updated = await db.prepare(`
        UPDATE subdomains SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ? AND ${dnsLeaseCondition} AND (
          ? <> 'ACTIVE' OR (
            NOT EXISTS (SELECT 1 FROM dns_records WHERE subdomain_id = ? AND (status <> 'ACTIVE' OR cloudflare_id IS NULL))
            AND (status <> 'PENDING' OR EXISTS (SELECT 1 FROM dns_records WHERE subdomain_id = ? AND status = 'ACTIVE'))
          )
        ) RETURNING id
      `).bind(status, id, id, token, status, id, id).first();
      if (!updated) throw new DnsOperationError(409, "The DNS provider must confirm the pending registration");
    });
    const [subdomain] = await readAdminSubdomains({ id });
    await logActivity({
      userId: auth.userId, subdomainId: id, event: "ADMIN_SUBDOMAIN_UPDATED", metadata: { id, status },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json(subdomain);
  } catch (error) {
    return dnsErrorResponse(error);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { id } = await params;
  const db = getD1();
  const owner = await db.prepare("SELECT user_id FROM subdomains WHERE id = ?").bind(id).first<string>("user_id");
  if (!owner) return NextResponse.json({ error: "Subdomain not found" }, { status: 404 });
  try {
    const subdomain = await removeSubdomain(db, createDnsBatchProvider(), owner, id);
    if (subdomain) {
      await logActivity({
        userId: auth.userId, event: "ADMIN_SUBDOMAIN_DELETED", metadata: { id, domain: subdomain.full_domain },
        ip: requestIp(req) ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
