import { requestIp } from "@/lib/security/request-ip";
import { isIP } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { managedDnsProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { getUserById } from "@/lib/db/users";
import { DnsOperationError } from "@/lib/dns/lease";
import { setDynamicAddress } from "@/lib/dns/records";
import { authenticateApiKey } from "@/lib/get-user-id";
import { getPlan } from "@/lib/plans";
import { getEffectivePlanId } from "@/lib/subscription";

const ddnsBody = z.object({
  hostname: z.string().min(1).max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i)
    .transform((hostname) => hostname.toLowerCase()),
  myip: z.string().max(45).nullish(),
  type: z.string().toUpperCase().pipe(z.enum(["A", "AAAA"])).nullish(),
});

function parseBasicAuth(header: string): string | null {
  const match = header.match(/^Basic\s+([a-z0-9+/]+={0,2})$/i);
  if (!match) return null;
  const decoded = Buffer.from(match[1], "base64").toString("utf-8");
  const separator = decoded.indexOf(":");
  return separator === -1 ? null : decoded.slice(separator + 1);
}

function authenticate(req: NextRequest) {
  const authorization = req.headers.get("authorization") ?? "";
  const key = /^Bearer (\S+)$/i.exec(authorization)?.[1] ?? parseBasicAuth(authorization);
  return key ? authenticateApiKey(key, "dns:write") : null;
}

async function update(req: NextRequest, userId: string, body: z.infer<typeof ddnsBody>) {
  const { hostname, type = "A", myip } = body;
  const recordType = type ?? "A";
  const ip = !myip || myip.toUpperCase() === "AUTO" ? requestIp(req) : myip;
  if (!ip || isIP(ip) !== (recordType === "A" ? 4 : 6)) {
    throw new DnsOperationError(400, "IP address does not match the record type");
  }

  const user = await getUserById(userId);
  const plan = getPlan(await getEffectivePlanId(userId, user?.plan));
  const result = await setDynamicAddress(getD1(), managedDnsProvider, userId, hostname, recordType, ip, plan.maxDnsRecords);
  if (result.changed) {
    await logActivity({
      userId, subdomainId: result.subdomainId, event: "DNS_UPDATED",
      description: `DDNS update for ${hostname}`, metadata: { type: recordType, hostname, changed: true },
      ip: requestIp(req) ?? undefined, userAgent: req.headers.get("user-agent") ?? undefined,
    });
  }
  return { status: result.changed ? "good" : "nochg", ip, hostname, type: recordType };
}

function ddnsResponse(message: string, status: number) {
  return new NextResponse(`${message}\n`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
}

export async function GET(req: NextRequest) {
  const userId = await authenticate(req);
  if (!userId) return ddnsResponse("badauth", 401);

  const params = req.nextUrl.searchParams;
  const body = ddnsBody.safeParse({ hostname: params.get("hostname"), type: params.get("type"), myip: params.get("myip") });
  if (!body.success) return ddnsResponse("notfqdn", 400);
  try {
    const result = await update(req, userId, body.data);
    return ddnsResponse(`${result.status} ${result.ip}`, 200);
  } catch (error) {
    if (error instanceof DnsOperationError && error.status === 404) return ddnsResponse("nohost", 404);
    if (error instanceof DnsOperationError && error.status === 400) return ddnsResponse("notfqdn", 400);
    return ddnsResponse("911", 503);
  }
}

export async function POST(req: NextRequest) {
  const userId = await authenticate(req);
  if (!userId) return NextResponse.json({ error: "badauth" }, { status: 401 });

  const body = ddnsBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid DDNS request" }, { status: 400 });
  try {
    return NextResponse.json(await update(req, userId, body.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DnsOperationError && error.status < 500) {
      return NextResponse.json({ error: error.status === 404 ? "nohost" : error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "911" }, { status: 503 });
  }
}
