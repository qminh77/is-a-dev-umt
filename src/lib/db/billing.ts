import { PLANS, type PlanId } from "../plans.ts";

export const subscriptionStatuses = ["PENDING", "ACTIVE", "FAILED", "CANCELLED", "EXPIRED"] as const;
export type SubscriptionStatus = typeof subscriptionStatuses[number];
export type PaymentMode = "test" | "prod";
type OrderPlan = Exclude<PlanId, "BRONZE">;

export type BillingRow = {
  id: string; user_id: string; plan: PlanId; order_id: string; order_amount_minor: number;
  payment_session_id: string | null; paid_amount_minor: number | null; currency: "INR";
  status: SubscriptionStatus; payment_mode: PaymentMode | null; payment_id: string | null;
  paid_at: string | null; expires_at: string | null; checkout_expires_at: string | null; created_at: string;
};

type PlanRow = {
  id: string; plan_id: PlanId; name: string | null; description: string | null; price_minor: number | null;
  features: string | null; is_active: number;
};

const plansByPriority = "CASE s.plan WHEN 'GOLD' THEN 2 WHEN 'SILVER' THEN 1 ELSE 0 END";
const eligible = "s.status = 'ACTIVE' AND s.paid_at IS NOT NULL AND s.expires_at > ? AND (s.payment_mode = 'prod' OR s.payment_mode = ?)";
const termMs = 30 * 86_400_000;
const checkoutMs = 30 * 60_000;

export class BillingError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function toMinorUnits(amount: number) {
  const minor = Math.round(amount * 100);
  if (!Number.isSafeInteger(minor) || minor < 0 || Math.abs(minor / 100 - amount) > 0.000000001) {
    throw new BillingError(400, "Invalid amount");
  }
  return minor;
}

export function describeOrder(row: BillingRow, now = new Date().toISOString()) {
  return {
    ...row,
    status: row.status === "ACTIVE" && row.expires_at && row.expires_at <= now ? "EXPIRED" as const : row.status,
    order_amount: row.order_amount_minor / 100,
    paid_amount: row.paid_amount_minor === null ? null : row.paid_amount_minor / 100,
  };
}

export async function readPlans(db: D1Database) {
  const { results } = await db.prepare("SELECT * FROM plan_configs").all<PlanRow>();
  const byId = new Map(results.map((row) => [row.plan_id, row]));
  return Object.values(PLANS).map((defaults) => {
    const row = byId.get(defaults.id);
    const price = defaults.id === "BRONZE" ? 0 : row?.price_minor == null ? defaults.price : row.price_minor / 100;
    return {
      ...defaults, price, priceDisplay: `₹${price}`, name: row?.name ?? defaults.name,
      description: row?.description ?? defaults.description,
      features: row?.features == null ? defaults.features : JSON.parse(row.features) as string[],
      dbId: row?.id ?? null, isActive: defaults.id === "BRONZE" || row?.is_active !== 0,
    };
  });
}

export async function savePlan(db: D1Database, planId: PlanId, fields: {
  name: string; description: string; price: number; features: string[]; isActive?: boolean;
}) {
  if (planId === "BRONZE" && fields.price !== 0) throw new BillingError(400, "The Bronze plan remains free");
  await db.prepare(`
    INSERT INTO plan_configs(id, plan_id, name, description, price_minor, features, is_active)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, coalesce(?7, 1))
    ON CONFLICT(plan_id) DO UPDATE SET name = excluded.name, description = excluded.description,
      price_minor = excluded.price_minor, features = excluded.features, is_active = coalesce(?7, plan_configs.is_active),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).bind(crypto.randomUUID(), planId, fields.name, fields.description, toMinorUnits(fields.price),
    JSON.stringify(fields.features), fields.isActive === undefined ? null : Number(fields.isActive)).run();
}

export function findOrder(db: D1Database, orderId: string, userId?: string) {
  const owner = userId === undefined ? "" : "AND user_id = ?";
  return db.prepare(`SELECT * FROM subscriptions WHERE order_id = ? ${owner}`)
    .bind(...(userId === undefined ? [orderId] : [orderId, userId])).first<BillingRow>();
}

export async function listOwnedOrders(db: D1Database, userId: string, page: number) {
  const { results } = await db.prepare(`
    SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC, id LIMIT 1000 OFFSET ?
  `).bind(userId, (page - 1) * 1000).all<BillingRow>();
  return results.map((row) => describeOrder(row));
}

export function findActiveOrder(db: D1Database, userId: string, includeTest: boolean, now = new Date().toISOString()) {
  return db.prepare(`
    SELECT s.* FROM subscriptions s WHERE s.user_id = ? AND ${eligible}
    ORDER BY ${plansByPriority} DESC, s.expires_at DESC, s.id LIMIT 1
  `).bind(userId, now, includeTest ? "test" : "prod").first<BillingRow>();
}

export async function reserveOrder(db: D1Database, input: {
  userId: string; plan: OrderPlan; priceMinor: number; mode: PaymentMode; includeTest: boolean;
}, now = Date.now()) {
  const id = crypto.randomUUID();
  const orderId = `ORD-${id.replaceAll("-", "")}`;
  const time = new Date(now).toISOString();
  const expires = new Date(now + checkoutMs).toISOString();
  const reuse = `s.user_id = ?1 AND s.plan = ?2 AND s.payment_mode = ?3 AND s.status = 'PENDING' AND s.checkout_expires_at > ?4`;
  const reserved = await db.prepare(`
    INSERT INTO subscriptions(id, user_id, plan, order_id, order_amount_minor, payment_mode, checkout_expires_at, created_at)
    SELECT ?5, ?1, ?2, ?6, ?7, ?3, ?8, ?4 FROM users u
    WHERE u.id = ?1 AND u.is_active = 1 AND u.is_banned = 0
      AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE ${reuse})
      AND NOT EXISTS (
        SELECT 1 FROM subscriptions s WHERE s.user_id = ?1 AND s.status = 'ACTIVE' AND s.paid_at IS NOT NULL
          AND s.expires_at > ?4 AND (s.payment_mode = 'prod' OR s.payment_mode = ?9)
          AND ${plansByPriority} >= ?10
      )
    RETURNING *
  `).bind(input.userId, input.plan, input.mode, time, id, orderId, input.priceMinor, expires,
    input.includeTest ? "test" : "prod", PLANS[input.plan].priority).first<BillingRow>();
  if (reserved) return { row: reserved, created: true };

  const existing = await db.prepare(`
    SELECT s.* FROM subscriptions s JOIN users u ON u.id = s.user_id WHERE ${reuse}
      AND u.is_active = 1 AND u.is_banned = 0
      AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
      AND NOT EXISTS (
        SELECT 1 FROM subscriptions s WHERE s.user_id = ?1 AND s.status = 'ACTIVE' AND s.paid_at IS NOT NULL
          AND s.expires_at > ?4 AND (s.payment_mode = 'prod' OR s.payment_mode = ?5)
          AND ${plansByPriority} >= ?6
      )
    ORDER BY s.checkout_expires_at DESC, s.id LIMIT 1
  `).bind(input.userId, input.plan, input.mode, time, input.includeTest ? "test" : "prod",
    PLANS[input.plan].priority).first<BillingRow>();
  if (existing) return { row: existing, created: false };
  throw new BillingError(409, "You already have this plan or a higher plan, or your account cannot start checkout");
}

export async function persistPaymentSession(db: D1Database, order: BillingRow, session: string) {
  const saved = await db.prepare(`
    UPDATE subscriptions SET payment_session_id = ?
    WHERE id = ? AND payment_mode = ? AND status = 'PENDING'
      AND (payment_session_id IS NULL OR payment_session_id = ?)
    RETURNING id
  `).bind(session, order.id, order.payment_mode, session).first();
  if (!saved) throw new BillingError(409, "This order is no longer available for checkout");
}

function refreshPlan(db: D1Database, userId: string, now: string, includeTest: boolean) {
  return db.prepare(`
    WITH effective AS (SELECT coalesce((
      SELECT s.plan FROM subscriptions s WHERE s.user_id = ?1 AND ${eligible}
      ORDER BY ${plansByPriority} DESC, s.expires_at DESC, s.id LIMIT 1
    ), 'BRONZE') AS plan)
    UPDATE users SET plan = (SELECT plan FROM effective), updated_at = ?
    WHERE id = ?1 AND plan IS NOT (SELECT plan FROM effective)
  `).bind(userId, now, includeTest ? "test" : "prod", now);
}

export interface ConfirmedPayment {
  orderId: string; paymentId: string; amount: number; currency: string; paidAt: string; mode: PaymentMode;
}

export async function applyConfirmedPayment(db: D1Database, order: BillingRow, payment: ConfirmedPayment,
  includeTest: boolean, now = Date.now()) {
  const amount = toMinorUnits(payment.amount);
  const paid = Date.parse(payment.paidAt);
  if (order.order_id !== payment.orderId || order.payment_mode !== payment.mode || order.currency !== payment.currency ||
      amount !== order.order_amount_minor || !payment.paymentId || payment.paymentId.length > 128 ||
      !Number.isFinite(paid) || paid > now + 300_000 || paid < Date.parse(order.created_at) - 300_000) {
    throw new BillingError(409, "The payment does not match this order");
  }

  const expires = new Date(paid + termMs).toISOString();
  const time = new Date(now).toISOString();
  const status = expires > time ? "ACTIVE" : "EXPIRED";
  const [updated] = await db.batch<BillingRow>([
    db.prepare(`
      UPDATE subscriptions SET status = ?1, paid_at = ?2, expires_at = ?3, paid_amount_minor = ?4, payment_id = ?5
      WHERE order_id = ?6 AND user_id = ?7 AND payment_mode = ?8 AND order_amount_minor = ?4 AND currency = ?9
        AND status IN ('PENDING', 'FAILED') AND paid_at IS NULL AND payment_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE payment_mode = ?8 AND payment_id = ?5)
      RETURNING *
    `).bind(status, new Date(paid).toISOString(), expires, amount, payment.paymentId, payment.orderId,
      order.user_id, payment.mode, payment.currency),
    db.prepare(`
      INSERT INTO activities(id, type, description, user_id, metadata)
      SELECT ?, 'SUBSCRIPTION_ACTIVATED', 'Payment confirmed by Cashfree', user_id, ?
      FROM subscriptions WHERE id = ? AND payment_id = ? AND status IN ('ACTIVE', 'EXPIRED')
      ON CONFLICT(id) DO NOTHING
    `).bind(`payment:${order.id}`, JSON.stringify({ orderId: order.order_id, plan: order.plan, amountMinor: amount,
      currency: order.currency, mode: payment.mode, status }), order.id, payment.paymentId),
    refreshPlan(db, order.user_id, time, includeTest),
  ]);
  const changed = updated.results[0];
  if (changed) return { row: describeOrder(changed, time), changed: true };

  const current = await findOrder(db, order.order_id, order.user_id);
  if (!current) throw new BillingError(404, "Order not found");
  if (current.paid_at && (current.payment_id === payment.paymentId || current.payment_id === null) &&
      current.payment_mode === payment.mode) {
    return { row: describeOrder(current, time), changed: false };
  }
  throw new BillingError(409, "The order cannot be activated or the payment is already linked");
}

export async function cancelSubscription(db: D1Database, id: string, includeTest: boolean, now = new Date().toISOString()) {
  const order = await db.prepare("SELECT * FROM subscriptions WHERE id = ?").bind(id).first<BillingRow>();
  if (!order) throw new BillingError(404, "Subscription not found");
  const [cancelled] = await db.batch<BillingRow>([
    db.prepare("UPDATE subscriptions SET status = 'CANCELLED' WHERE id = ? AND status = 'ACTIVE' RETURNING *").bind(id),
    refreshPlan(db, order.user_id, now, includeTest),
  ]);
  if (!cancelled.results[0]) throw new BillingError(409, "Only active subscriptions can be cancelled");
  return order;
}

export async function expireOwnedSubscriptions(db: D1Database, userId: string,
  includeTest: boolean, now = new Date().toISOString()) {
  await db.batch([
    db.prepare("UPDATE subscriptions SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE' AND expires_at <= ?")
      .bind(userId, now),
    refreshPlan(db, userId, now, includeTest),
  ]);
}

export async function listAdminOrders(db: D1Database, status: SubscriptionStatus | "ALL", page: number, limit: number) {
  const now = new Date().toISOString();
  const current = "CASE WHEN s.status = 'ACTIVE' AND s.expires_at <= ?1 THEN 'EXPIRED' ELSE s.status END";
  const [data, total] = await db.batch<Record<string, unknown>>([
    db.prepare(`
      SELECT s.*, u.name AS account_name, u.email AS account_email
      FROM subscriptions s JOIN users u ON u.id = s.user_id
      WHERE ?2 = 'ALL' OR ${current} = ?2 ORDER BY s.created_at DESC, s.id LIMIT ?3 OFFSET ?4
    `).bind(now, status, limit, (page - 1) * limit),
    db.prepare(`SELECT count(*) AS count FROM subscriptions s WHERE ?2 = 'ALL' OR ${current} = ?2`).bind(now, status),
  ]);
  const rows = data.results as unknown as (BillingRow & { account_name: string | null; account_email: string })[];
  return {
    subscriptions: rows.map(({ account_name, account_email, ...row }) => ({
      ...describeOrder(row, now), users: { name: account_name, email: account_email },
    })),
    total: Number(total.results[0]?.count ?? 0), page, limit,
  };
}
