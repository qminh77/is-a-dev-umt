import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { createDnsBatchProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { getOwnedSubdomains } from "@/lib/db/dns-store";
import { dnsErrorResponse } from "@/lib/dns/route-error";
import { editSubdomain, removeSubdomain } from "@/lib/dns/subdomain-changes";
import { getUserId } from "@/lib/get-user-id";
import { camelCaseKeys } from "@/lib/transform";

const subdomainPatch = z.object({
  dnsMode: z.enum(["STANDARD", "DELEGATED"]).optional(),
  target: z.string().trim().min(1).max(4096).optional(),
  type: z.enum(["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA"]).optional(),
  proxied: z.boolean().optional(),
  priority: z.number().int().min(0).max(65535).optional(),
  nameservers: z.array(z.string().max(253)).max(8).optional(),
}).refine((fields) => Object.keys(fields).length > 0);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const [subdomain] = await getOwnedSubdomains(getD1(), userId, id);
  if (!subdomain) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ subdomain: camelCaseKeys(subdomain) });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = subdomainPatch.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid subdomain changes" }, { status: 400 });

  const { id } = await params;
  try {
    const subdomain = await editSubdomain(getD1(), createDnsBatchProvider(), userId, id, body.data);
    await logActivity({
      userId,
      subdomainId: id,
      event: "SUBDOMAIN_UPDATED",
      metadata: { id, name: subdomain.full_domain, type: subdomain.type, dnsMode: subdomain.dns_mode },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json({ subdomain: camelCaseKeys(subdomain) });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  try {
    const subdomain = await removeSubdomain(getD1(), createDnsBatchProvider(), userId, id);
    if (subdomain) {
      await logActivity({
        userId,
        event: "SUBDOMAIN_DELETED",
        metadata: { id, name: subdomain.full_domain },
        ip: requestIp(req) ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
