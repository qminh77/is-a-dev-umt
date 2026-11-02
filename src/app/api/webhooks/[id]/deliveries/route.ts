import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { listDeliveries } from "@/lib/db/webhooks";
import { getUserId } from "@/lib/get-user-id";

const limit = z.coerce.number().int().min(1).max(100).default(20);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = limit.safeParse(req.nextUrl.searchParams.get("limit") ?? undefined);
  if (!input.success) return NextResponse.json({ error: "Invalid limit" }, { status: 400 });
  const rows = await listDeliveries(getD1(), userId, input.data, (await params).id);
  return NextResponse.json(rows, { headers: { "Cache-Control": "no-store" } });
}
