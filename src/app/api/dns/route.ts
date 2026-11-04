import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { managedDnsProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { getUserById } from "@/lib/db/users";
import { newRecordRequest } from "@/lib/dns/record-schema";
import { addManagedRecord } from "@/lib/dns/records";
import { dnsErrorResponse } from "@/lib/dns/route-error";
import { getUserId } from "@/lib/get-user-id";
import { notify } from "@/lib/notifications";
import { getPlan } from "@/lib/plans";
import { getEffectivePlanId } from "@/lib/subscription";
import { camelCaseKeys } from "@/lib/transform";


export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = newRecordRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid DNS record data" }, { status: 400 });
  const { subdomainId, ...input } = body.data;

  const user = await getUserById(userId);
  const plan = getPlan(await getEffectivePlanId(userId, user?.plan));

  try {
    const { record, subdomain } = await addManagedRecord(getD1(), managedDnsProvider,
      userId, subdomainId, input, plan.maxDnsRecords);

    await logActivity({
      userId,
      subdomainId,
      event: "DNS_CREATED",
      metadata: { id: record.id, type: record.type, name: record.name },
      ip: requestIp(req) ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    await notify(userId, "dns_created", {
      subdomain: subdomain.name, domain: subdomain.domain, record_type: record.type, record_content: record.content,
    }).catch(() => undefined);

    return NextResponse.json({ record: camelCaseKeys(record) }, { status: 201 });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
