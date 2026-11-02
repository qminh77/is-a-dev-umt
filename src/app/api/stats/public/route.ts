import { NextResponse } from "next/server";
import { getDnsSummary } from "@/lib/db/dns-summary";
import { countUsers } from "@/lib/db/users";

export const dynamic = "force-dynamic";

export async function GET() {
  const [{ count }, summary] = await Promise.all([countUsers(), getDnsSummary()]);
  return NextResponse.json({
    subdomains: summary.subdomains,
    dnsRecords: summary.records,
    users: count,
    uptime: null,
  }, { headers: { "Cache-Control": "public, max-age=30" } });
}
