import { NextRequest, NextResponse } from "next/server";
import { buildInvoice } from "@/lib/billing-invoice";
import { getD1 } from "@/lib/db";
import { findOrder, readPlans } from "@/lib/db/billing";
import { getUserById } from "@/lib/db/users";
import { getUserId } from "@/lib/get-user-id";
import { getPlan } from "@/lib/plans";

export async function GET(req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { orderId } = await params;

  const db = getD1();
  const order = await findOrder(db, orderId, userId);
  if (!order) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  const [user, plans] = await Promise.all([getUserById(userId), readPlans(db)]);
  const plan = plans.find(({ id }) => id === order.plan) ?? getPlan(order.plan);
  return NextResponse.json({ invoice: buildInvoice(order, plan, user) },
    { headers: { "Cache-Control": "no-store" } });
}
