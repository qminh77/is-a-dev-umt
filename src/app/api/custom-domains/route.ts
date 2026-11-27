import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { addCustomDomain, CustomDomainError, getCustomDomains } from "@/lib/custom-domains";
import { getD1 } from "@/lib/db";
import { getUserId } from "@/lib/get-user-id";

const claim = z.object({ domain: z.string().trim().min(1).max(2048), subdomainId: z.string().min(1).max(128).nullish() });

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const data = await getCustomDomains(getD1(), userId);
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = claim.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid domain request" }, { status: 400 });
  try {
    const data = await addCustomDomain(getD1(), userId, input.data.domain, input.data.subdomainId ?? null);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomDomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Domain registration is temporarily unavailable" }, { status: 503 });
  }
}
