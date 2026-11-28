import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { managedDnsProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { readAdminDnsRecords } from "@/lib/db/admin-dns";
import { newRecordRequest } from "@/lib/dns/record-schema";
import { addManagedRecord } from "@/lib/dns/records";
import { dnsErrorResponse } from "@/lib/dns/route-error";

const pageNumber = z.coerce.number().int().min(1).max(10000).default(1);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const page = pageNumber.safeParse(req.nextUrl.searchParams.get("page") ?? undefined);
  if (!page.success) return NextResponse.json({ error: "Invalid page" }, { status: 400 });
  return NextResponse.json(await readAdminDnsRecords(page.data));
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const body = newRecordRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid DNS record data" }, { status: 400 });
  const { subdomainId, ...input } = body.data;

  const db = getD1();
  const owner = await db.prepare("SELECT user_id FROM subdomains WHERE id = ?").bind(subdomainId).first<string>("user_id");
  if (!owner) return NextResponse.json({ error: "Subdomain not found" }, { status: 404 });
  try {
    const { record, subdomain } = await addManagedRecord(db, managedDnsProvider, owner, subdomainId, input, Number.MAX_SAFE_INTEGER);
    await logActivity({
      userId: auth.userId, subdomainId, event: "ADMIN_DNS_CREATED",
      metadata: { id: record.id, type: record.type, name: record.name },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json({ record: { ...record,
      subdomain: { name: subdomain.name, domain: subdomain.domain, user_id: owner } } }, { status: 201 });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
