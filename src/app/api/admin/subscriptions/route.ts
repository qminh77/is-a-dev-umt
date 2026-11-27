import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { billingErrorResponse } from "@/lib/billing-http";
import { getD1 } from "@/lib/db";
import { cancelSubscription, listAdminOrders, subscriptionStatuses } from "@/lib/db/billing";
import { notify } from "@/lib/notifications";
import { sandboxEntitlementsEnabled } from "@/lib/subscription";

const filters = z.object({
  status: z.enum(["ALL", ...subscriptionStatuses]).default("ALL"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const cancel = z.object({ subscriptionId: z.string().min(1).max(128) });

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const input = filters.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid subscription filters" }, { status: 400 });
  const { status, page, limit } = input.data;
  return NextResponse.json(await listAdminOrders(getD1(), status, page, limit),
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const body = cancel.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid subscription ID" }, { status: 400 });

  try {
    const db = getD1();
    const { subscriptionId } = body.data;
    const sub = await cancelSubscription(db, subscriptionId, sandboxEntitlementsEnabled());
    await logActivity({
      userId: sub.user_id, event: "SUBSCRIPTION_CANCELLED",
      metadata: { subscriptionId, plan: sub.plan, cancelledBy: auth.userId },
    });
    await notify(sub.user_id, "plan_changed", { plan: await db.prepare("SELECT plan FROM users WHERE id = ?")
      .bind(sub.user_id).first<string>("plan") ?? "BRONZE" }).catch(() => undefined);
    return NextResponse.json({ success: true });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
