import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { managedDnsProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { editManagedRecord, removeManagedRecord } from "@/lib/dns/records";
import { dnsErrorResponse } from "@/lib/dns/route-error";
import { getUserId } from "@/lib/get-user-id";
import { notify } from "@/lib/notifications";
import { camelCaseKeys } from "@/lib/transform";

const recordPatch = z.object({
  content: z.string().min(1).max(4096).optional(),
  ttl: z.number().int().min(1).max(86400).optional(),
  priority: z.number().int().min(0).max(65535).optional(),
  proxied: z.boolean().optional(),
}).refine((fields) => Object.keys(fields).length > 0);

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = recordPatch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid DNS record changes" }, { status: 400 });

  try {
    const record = await editManagedRecord(getD1(), managedDnsProvider, userId, id, body.data);
    await logActivity({
      userId,
      subdomainId: record.subdomain_id,
      event: "DNS_UPDATED",
      metadata: { id, type: record.type, name: record.name },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    await notify(userId, "dns_updated", {
      subdomain: record.name, record_type: record.type, record_content: record.content,
    }).catch(() => undefined);
    return NextResponse.json({ record: camelCaseKeys(record) });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  try {
    const record = await removeManagedRecord(getD1(), managedDnsProvider, userId, id);
    await logActivity({
      userId,
      subdomainId: record.subdomainId,
      event: "DNS_DELETED",
      metadata: { id, type: record.type, name: record.name },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
