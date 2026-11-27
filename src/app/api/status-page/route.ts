import { NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { listDnsRecords } from "@/lib/cloudflare";
import { getDnsSummary } from "@/lib/db/dns-summary";
import { countUsers } from "@/lib/db/users";

export const dynamic = "force-dynamic";

type Health = { id: string; label: string; status: "UP" | "DOWN" | "UNKNOWN"; responseTimeMs: number | null };

async function check(id: string, label: string, operation?: () => Promise<unknown>): Promise<Health> {
  if (!operation) return { id, label, status: "UNKNOWN", responseTimeMs: null };
  const start = Date.now();
  try {
    await operation();
    return { id, label, status: "UP", responseTimeMs: Date.now() - start };
  } catch {
    return { id, label, status: "DOWN", responseTimeMs: Date.now() - start };
  }
}

export async function GET() {
  const { DB, STORAGE } = getCloudflareContext().env;
  const dnsConfigured = Boolean(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ZONE_ID);
  const [services, counts] = await Promise.all([
    Promise.all([
      check("api", "API", async () => undefined),
      check("database", "D1 Database", () => DB.prepare("SELECT 1 AS available").first()),
      check("edge-functions", "Cloudflare Workers", async () => undefined),
      check("dns", "DNS Management", dnsConfigured ? () => listDnsRecords({ per_page: 1 }) : undefined),
      check("auth", "Authentication Configuration", process.env.NEXTAUTH_SECRET
        ? () => DB.prepare("SELECT id FROM users LIMIT 1").first() : undefined),
      check("storage", "R2 Storage", () => STORAGE.head("health-check")),
    ]),
    Promise.all([countUsers(), getDnsSummary()]).catch(() => null),
  ]);

  const stats = counts
    ? { users: counts[0].count, subdomains: counts[1].subdomains, dnsRecords: counts[1].records }
    : { users: null, subdomains: null, dnsRecords: null };
  const operational = services.filter(({ status }) => status === "UP").length;
  const degraded = services.filter(({ status }) => status === "DOWN").length;
  return NextResponse.json({
    summary: { totalServices: services.length, operational, degraded, unknown: services.length - operational - degraded },
    services,
    stats,
  }, { headers: { "Cache-Control": "public, max-age=30" } });
}
