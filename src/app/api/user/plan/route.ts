import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/get-user-id";
import { getEffectivePlanId } from "@/lib/subscription";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ plan: await getEffectivePlanId(userId) }, { headers: { "Cache-Control": "no-store" } });
}
