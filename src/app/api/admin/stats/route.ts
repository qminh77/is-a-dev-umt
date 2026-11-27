import { NextResponse } from "next/server";
import { getDnsSummary, recentSubdomainSummary } from "@/lib/db/dns-summary";
import { countUsers, listRecentUsers } from "@/lib/db/users";
import { camelCaseKeys } from "@/lib/transform";
import { requireAdmin } from "@/lib/admin-auth-guard";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const [{ count }, summary, recentUsers, recentSubdomains] = await Promise.all([
    countUsers(), getDnsSummary(), listRecentUsers(5), recentSubdomainSummary(5),
  ]);
  return NextResponse.json({
    stats: { totalUsers: count, totalSubdomains: summary.subdomains, totalRecords: summary.records },
    recentUsers: recentUsers.map(({ id, name, email, created_at }) => ({ id, name, email, createdAt: created_at })),
    recentSubdomains: camelCaseKeys(recentSubdomains),
  });
}
