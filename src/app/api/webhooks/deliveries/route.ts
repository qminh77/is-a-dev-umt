import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { listDeliveries } from "@/lib/db/webhooks";
import { getUserId } from "@/lib/get-user-id";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("webhook_id") ?? undefined;
  if (id && id.length > 128) return NextResponse.json({ error: "Invalid webhook ID" }, { status: 400 });
  return NextResponse.json(await listDeliveries(getD1(), userId, 50, id), { headers: { "Cache-Control": "no-store" } });
}
