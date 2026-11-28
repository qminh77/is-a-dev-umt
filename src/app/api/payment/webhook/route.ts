import { requestIp } from "@/lib/security/request-ip";
import { NextResponse } from "next/server";
import { billingErrorResponse } from "@/lib/billing-http";
import { paidWebhook, signedWebhookMode, webhookEvent } from "@/lib/cashfree";
import { getD1 } from "@/lib/db";
import { applyConfirmedPayment, BillingError, findOrder, toMinorUnits } from "@/lib/db/billing";
import { notify } from "@/lib/notifications";
import { sandboxEntitlementsEnabled } from "@/lib/subscription";

const limit = 100 * 1024;

async function readPayload(request: Request) {
  if (Number(request.headers.get("content-length")) > limit) throw new BillingError(413, "Payload too large");
  if (!request.body) throw new BillingError(400, "Missing payment event");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel().catch(() => undefined);
        throw new BillingError(413, "Payload too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const raw = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    raw.set(chunk, offset);
    offset += chunk.length;
  }
  return raw;
}

export async function POST(req: Request) {
  try {
    const allowedIps = (process.env.CASHFREE_WEBHOOK_IPS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
    if (allowedIps.length && !allowedIps.includes(requestIp(req) ?? "")) {
      throw new BillingError(403, "Forbidden");
    }

    const raw = await readPayload(req);
    const signature = req.headers.get("x-webhook-signature") ?? "";
    const timestamp = req.headers.get("x-webhook-timestamp") ?? "";
    const stamp = Number(timestamp) * (timestamp.length === 10 ? 1000 : 1);
    if (stamp > Date.now() + 300_000) throw new BillingError(401, "Invalid event timestamp");
    const mode = await signedWebhookMode(signature, timestamp, raw);
    if (!mode) throw new BillingError(401, "Invalid payment signature");

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch {
      throw new BillingError(400, "Invalid payment event");
    }
    const event = webhookEvent.safeParse(payload);
    if (!event.success) throw new BillingError(400, "Invalid payment event");
    if (event.data.type !== "PAYMENT_SUCCESS_WEBHOOK") return NextResponse.json({ success: true });
    const parsed = paidWebhook.safeParse(payload);
    if (!parsed.success) throw new BillingError(400, "Invalid successful payment event");

    const { data: { order: evidence, payment }, event_time } = parsed.data;
    const db = getD1();
    const order = await findOrder(db, evidence.order_id);
    if (!order) return NextResponse.json({ success: true });
    if (order.currency !== evidence.order_currency || order.order_amount_minor !== toMinorUnits(evidence.order_amount)
        || (evidence.order_status && evidence.order_status !== "PAID") || payment.is_captured === false) {
      throw new BillingError(409, "The payment does not match this order");
    }
    const includeTest = sandboxEntitlementsEnabled();
    const result = await applyConfirmedPayment(db, order, {
      orderId: evidence.order_id, paymentId: payment.cf_payment_id, amount: payment.payment_amount,
      currency: payment.payment_currency, paidAt: payment.payment_completion_time ?? event_time, mode,
    }, includeTest);
    if (result.changed && result.row.status === "ACTIVE" && (mode === "prod" || includeTest)) {
      await notify(order.user_id, "plan_changed", { plan: await db.prepare("SELECT plan FROM users WHERE id = ?")
        .bind(order.user_id).first<string>("plan") ?? order.plan }).catch(() => undefined);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
