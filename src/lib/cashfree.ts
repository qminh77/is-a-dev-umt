import "server-only";
import { z } from "zod";
import { brand } from "./brand";
import { cashfreeSignatureMatches } from "./cashfree-signature";
import { BillingError, toMinorUnits, type BillingRow, type ConfirmedPayment, type PaymentMode } from "./db/billing";

export const cashfreeOrderId = z.string().min(3).max(45).regex(/^[A-Za-z0-9_-]+$/);
const paymentId = z.union([z.string().min(1).max(128), z.number().int().nonnegative().safe()])
  .transform(String);
const orderResponse = z.object({
  order_id: cashfreeOrderId, order_amount: z.number(), order_currency: z.string(),
  order_status: z.string(), payment_session_id: z.string().min(1).max(4096).nullish(),
  order_expiry_time: z.string().optional(),
});
const paymentResponse = z.object({
  cf_payment_id: paymentId, order_id: cashfreeOrderId, payment_status: z.string(),
  payment_amount: z.number(), payment_currency: z.string(), is_captured: z.boolean().optional(),
  payment_completion_time: z.string().nullish(), payment_time: z.string(),
});

export const webhookEvent = z.object({ type: z.string() });
export const paidWebhook = z.object({
  type: z.literal("PAYMENT_SUCCESS_WEBHOOK"),
  event_time: z.string(),
  data: z.object({
    order: z.object({
      order_id: cashfreeOrderId, order_amount: z.number(), order_currency: z.string(),
      order_status: z.string().optional(),
    }),
    payment: z.object({
      cf_payment_id: paymentId, payment_status: z.literal("SUCCESS"), payment_amount: z.number(),
      payment_currency: z.string(), payment_time: z.string(),
      payment_completion_time: z.string().nullish(), is_captured: z.boolean().optional(),
    }),
  }),
});

function credentials(mode: PaymentMode) {
  return mode === "test"
    ? { appId: process.env.CASHFREE_APP_ID_TEST, key: process.env.CASHFREE_SECRET_KEY_TEST, base: "https://sandbox.cashfree.com/pg" }
    : { appId: process.env.CASHFREE_APP_ID, key: process.env.CASHFREE_SECRET_KEY, base: "https://api.cashfree.com/pg" };
}

export function cashfreeConfigured(mode: PaymentMode) {
  const { appId, key } = credentials(mode);
  return Boolean(appId && key);
}

class CashfreeFailure extends BillingError {
  readonly providerStatus: number;

  constructor(providerStatus: number) {
    super(providerStatus === 429 || providerStatus >= 500 ? 503 : 502, "The payment provider could not confirm the request");
    this.providerStatus = providerStatus;
  }
}

async function requestCashfree(mode: PaymentMode, path: string, input?: { body: unknown; idempotencyKey: string }) {
  const { appId, key, base } = credentials(mode);
  if (!appId || !key) throw new BillingError(503, "The payment provider is unavailable");
  let response: Response;
  try {
    response = await fetch(base + path, {
      method: input ? "POST" : "GET",
      redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store",
      headers: {
        "x-api-version": "2023-08-01", "x-client-id": appId, "x-client-secret": key,
        ...(input ? { "Content-Type": "application/json", "x-idempotency-key": input.idempotencyKey } : {}),
      },
      body: input ? JSON.stringify(input.body) : undefined,
    });
  } catch {
    throw new CashfreeFailure(503);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new CashfreeFailure(response.status);
  }
  return response.json().catch(() => { throw new CashfreeFailure(502); });
}

function confirmOrder(response: unknown, order: BillingRow) {
  const parsed = orderResponse.safeParse(response);
  if (!parsed.success || parsed.data.order_id !== order.order_id || parsed.data.order_currency !== order.currency ||
      toMinorUnits(parsed.data.order_amount) !== order.order_amount_minor) {
    throw new BillingError(502, "The payment provider did not confirm the order");
  }
  return parsed.data;
}

export async function createOrder(order: BillingRow, customer: { id: string; email?: string; phone: string }, retry: boolean) {
  const mode = order.payment_mode;
  if (!mode || !order.checkout_expires_at) throw new BillingError(409, "Invalid checkout order");
  const orderPath = `/orders/${encodeURIComponent(order.order_id)}`;
  const localExpiry = Date.parse(order.checkout_expires_at);
  const checkoutOrder = (response: unknown) => {
    const value = confirmOrder(response, order);
    const expiry = Date.parse(value.order_expiry_time ?? "");
    if (!Number.isFinite(expiry) || expiry > localExpiry) {
      throw new BillingError(502, "The payment provider did not confirm the checkout expiry");
    }
    return value;
  };
  if (retry) {
    try {
      return checkoutOrder(await requestCashfree(mode, orderPath));
    } catch (error) {
      if (!(error instanceof CashfreeFailure) || error.providerStatus !== 404) throw error;
    }
  }

  const origin = new URL(process.env.APP_URL ?? brand.url).origin;
  try {
    return checkoutOrder(await requestCashfree(mode, "/orders", {
      idempotencyKey: order.id,
      body: {
        order_id: order.order_id, order_amount: order.order_amount_minor / 100, order_currency: order.currency,
        order_expiry_time: order.checkout_expires_at,
        customer_details: { customer_id: customer.id, customer_email: customer.email, customer_phone: customer.phone },
        order_meta: { return_url: origin + "/dashboard/upgrade?order_id={order_id}" },
      },
    }));
  } catch (error) {
    if (!(error instanceof CashfreeFailure) || (error.providerStatus < 500 && error.providerStatus !== 409)) throw error;
    try {
      return checkoutOrder(await requestCashfree(mode, orderPath));
    } catch (lookupError) {
      if (lookupError instanceof CashfreeFailure && lookupError.providerStatus === 404) throw error;
      throw lookupError;
    }
  }
}

export async function verifyPayment(order: BillingRow): Promise<ConfirmedPayment | null> {
  const mode = order.payment_mode;
  if (!mode) throw new BillingError(409, "This historical order needs payment reconciliation");
  const path = `/orders/${encodeURIComponent(order.order_id)}`;
  const orderResponse = confirmOrder(await requestCashfree(mode, path), order);
  if (orderResponse.order_status !== "PAID") return null;

  const payments = z.array(paymentResponse).safeParse(await requestCashfree(mode, path + "/payments"));
  if (!payments.success) throw new BillingError(502, "The payment provider did not confirm the transaction");
  const payment = payments.data.find((value) => value.order_id === order.order_id && value.payment_currency === order.currency &&
    value.payment_status === "SUCCESS" && value.is_captured !== false && toMinorUnits(value.payment_amount) === order.order_amount_minor);
  if (!payment) throw new BillingError(502, "The payment provider did not confirm the transaction");
  return {
    mode, orderId: order.order_id, paymentId: payment.cf_payment_id,
    amount: payment.payment_amount, currency: payment.payment_currency, paidAt: payment.payment_completion_time ?? payment.payment_time,
  };
}

export async function signedWebhookMode(signature: string, timestamp: string, body: Uint8Array<ArrayBuffer>) {
  const modes = ["prod", "test"] as const;
  const verified = await Promise.all(modes.map((mode) =>
    cashfreeSignatureMatches(signature, timestamp, body, credentials(mode).key ?? "")));
  if (verified.filter(Boolean).length !== 1) return null;
  return modes[verified.indexOf(true)];
}
