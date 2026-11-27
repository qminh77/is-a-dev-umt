import { NextResponse } from "next/server";
import { brand } from "@/lib/brand";
import { listRootDomains } from "@/lib/db/root-domains";

export async function GET() {
  try {
    const domains = await listRootDomains(true);
    return NextResponse.json({
      domains: domains.map((domain) => domain.domain),
      defaultDomain: domains.find((domain) => domain.domain === brand.domain)?.domain
        ?? domains.find((domain) => domain.isDefault)?.domain ?? domains[0]?.domain ?? null,
    });
  } catch {
    return NextResponse.json({ error: "Failed to fetch domains" }, { status: 500 });
  }
}
