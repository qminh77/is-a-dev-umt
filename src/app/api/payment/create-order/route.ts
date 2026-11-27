import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { billingErrorResponse } from "@/lib/billing-http";
import { cashfreeConfigured, createOrder } from "@/lib/cashfree";
import { getD1 } from "@/lib/db";
import { BillingError, persistPaymentSession, readPlans, reserveOrder, toMinorUnits } from "@/lib/db/billing";
import { getUserById } from "@/lib/db/users";
import { getUserId } from "@/lib/get-user-id";
import { getSettings } from "@/lib/settings-store";
import { isPlaceholderEmail } from "@/lib/sms";
import { checkoutEnabled, sandboxEntitlementsEnabled } from "@/lib/subscription";

const checkout = z.object({ planId: z.enum(["SILVER", "GOLD"]) });

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const request = checkout.safeParse(await req.json().catch(() => null));
  if (!request.success) return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
  if (!checkoutEnabled()) return NextResponse.json({ error: "New paid subscriptions are disabled" }, { status: 503 });

  try {
    const db = getD1();
    const planId = request.data.planId;
    const [user, settings, plans] = await Promise.all([getUserById(userId), getSettings(), readPlans(db)]);
    if (!user) throw new BillingError(404, "Account not found");
    const plan = plans.find((candidate) => candidate.id === planId);
    if (!plan?.isActive || plan.price < 1) throw new BillingError(400, "This plan is unavailable");
    const mode = settings.payment_mode === "prod" ? "prod" : "test";
    const includeTest = sandboxEntitlementsEnabled();
    if (!cashfreeConfigured(mode) || (mode === "test" && !includeTest)) {
      throw new BillingError(503, "Checkout is temporarily unavailable");
    }
    if (!user.phone) throw new BillingError(400, "Add a verified phone number in account settings before checking out");

    const { row, created } = await reserveOrder(db, { userId, plan: planId, priceMinor: toMinorUnits(plan.price), mode, includeTest });
    let sessionId = row.payment_session_id;
    if (!sessionId) {
      const confirmed = await createOrder(row, {
        id: userId, email: isPlaceholderEmail(user.email) ? undefined : user.email, phone: user.phone,
      }, !created);
      if (confirmed.order_status !== "ACTIVE" || !confirmed.payment_session_id) {
        throw new BillingError(409, "This checkout order cannot accept a payment");
      }
      sessionId = confirmed.payment_session_id;
      await persistPaymentSession(db, row, sessionId);
    }
    return NextResponse.json({
      success: true, payment_session_id: sessionId, order_id: row.order_id,
      amount: row.order_amount_minor / 100, mode: row.payment_mode === "test" ? "sandbox" : "production",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
