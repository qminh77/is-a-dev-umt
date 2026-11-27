import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { listOwnedOrders, readPlans } from "@/lib/db/billing";
import { getUserId } from "@/lib/get-user-id";

const pageNumber = z.coerce.number().int().min(1).max(10000).default(1);

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const page = pageNumber.safeParse(req.nextUrl.searchParams.get("page") ?? undefined);
  if (!page.success) return NextResponse.json({ error: "Invalid page" }, { status: 400 });
  const db = getD1();
  const [orders, plans] = await Promise.all([listOwnedOrders(db, userId, page.data), readPlans(db)]);
  const names = new Map(plans.map((plan) => [plan.id, plan.name]));
  const invoices = orders.map((sub) => ({
    order_id: sub.order_id, plan: sub.plan, plan_name: names.get(sub.plan) ?? sub.plan,
    amount: sub.paid_amount ?? sub.order_amount, amount_display: `Rs ${sub.paid_amount ?? sub.order_amount}`,
    status: sub.status, created_at: sub.created_at,
  }));
  return NextResponse.json({ invoices }, { headers: { "Cache-Control": "no-store" } });
}
