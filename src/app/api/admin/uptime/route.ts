import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";
import { getAdminMonitors } from "@/lib/db/uptime";

const pageNumber = z.coerce.number().int().min(1).max(10000).default(1);

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const page = pageNumber.safeParse(req.nextUrl.searchParams.get("page") ?? undefined);
  if (!page.success) return NextResponse.json({ success: false, error: "Invalid page" }, { status: 400 });
  const data = await getAdminMonitors(getD1(), page.data);
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}
