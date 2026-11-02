import { NextRequest, NextResponse } from "next/server";
import { billingErrorResponse } from "@/lib/billing-http";
import { cashfreeOrderId, verifyPayment } from "@/lib/cashfree";
import { getD1 } from "@/lib/db";
import { applyConfirmedPayment, BillingError, describeOrder, findOrder } from "@/lib/db/billing";
import { getUserId } from "@/lib/get-user-id";
import { notify } from "@/lib/notifications";
import { sandboxEntitlementsEnabled } from "@/lib/subscription";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = cashfreeOrderId.safeParse(req.nextUrl.searchParams.get("order_id"));
  if (!id.success) return NextResponse.json({ error: "Invalid order ID" }, { status: 400 });

  try {
    const db = getD1();
    const order = await findOrder(db, id.data, userId);
    if (!order) throw new BillingError(404, "Order not found");

    const includeTest = sandboxEntitlementsEnabled();
    const response = (status: string) => NextResponse.json({
      success: status === "ACTIVE" && (order.payment_mode === "prod" || (includeTest && order.payment_mode === "test")),
      plan: order.plan, status,
    }, { headers: { "Cache-Control": "no-store" } });
    if (order.paid_at || order.status === "CANCELLED" || order.status === "EXPIRED") {
      return response(describeOrder(order).status);
    }

    const payment = await verifyPayment(order);
    if (!payment) return response(order.status);
    const result = await applyConfirmedPayment(db, order, payment, includeTest);
    if (result.changed && result.row.status === "ACTIVE" && (payment.mode === "prod" || includeTest)) {
      await notify(userId, "plan_changed", { plan: await db.prepare("SELECT plan FROM users WHERE id = ?")
        .bind(userId).first<string>("plan") ?? order.plan }).catch(() => undefined);
    }
    return response(result.row.status);
  } catch (error) {
    return billingErrorResponse(error);
  }
}
