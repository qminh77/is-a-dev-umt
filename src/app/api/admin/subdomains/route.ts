import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { readAdminSubdomains } from "@/lib/db/admin-dns";
import { getDnsSummary } from "@/lib/db/dns-summary";

const query = z.object({
  status: z.enum(["", "ACTIVE", "SUSPENDED", "PENDING", "FAILED", "INACTIVE"]).default(""),
  search: z.string().trim().max(253).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const filters = query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!filters.success) return NextResponse.json({ error: "Invalid subdomain filters" }, { status: 400 });

  const [subdomains, counts] = await Promise.all([readAdminSubdomains(filters.data), getDnsSummary()]);
  return NextResponse.json({
    subdomains,
    counts: { total: counts.subdomains, active: counts.active, suspended: counts.suspended, pending: counts.pending },
  }, { headers: { "Cache-Control": "no-store" } });
}
