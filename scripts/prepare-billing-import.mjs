import { z } from "zod";
import { checkUnique, insert, runImportCli } from "./d1-import-utils.mjs";

const text = z.string().refine((value) => !value.includes("\0"));
const id = text.min(1).max(128);
const datetime = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const money = z.union([z.number(), z.string().regex(/^\d+(?:\.\d{1,2})?$/)]).transform(Number)
  .refine((value) => {
    const minor = Math.round(value * 100);
    return Number.isSafeInteger(minor) && minor >= 0 && Math.abs(minor / 100 - value) <= 0.000000001;
  }).transform((amount) => Math.round(amount * 100));
const plan = z.enum(["BRONZE", "SILVER", "GOLD"]);
const mode = z.enum(["test", "prod"]);
const schema = z.object({
  payment_mode: mode.optional(),
  plan_configs: z.array(z.object({
    id, plan_id: plan, name: text.nullish(), description: text.nullish(), price: money.nullish(),
    features: z.array(text).nullish(), is_active: z.boolean().nullish(),
    created_at: datetime, updated_at: datetime.nullish(),
  })).default([]),
  subscriptions: z.array(z.object({
    id, user_id: id, plan, order_id: id, order_amount: money, payment_session_id: text.nullish(),
    paid_amount: money.nullish(), currency: z.literal("INR").default("INR"),
    status: z.enum(["PENDING", "ACTIVE", "FAILED", "CANCELLED", "EXPIRED"]),
    payment_mode: mode.nullish(), payment_id: id.nullish(), paid_at: datetime.nullish(),
    checkout_expires_at: datetime.nullish(), created_at: datetime,
  })).default([]),
});

export function prepareBillingImport(input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error("Invalid billing export fields: " + parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }
  const { payment_mode: defaultMode, plan_configs, subscriptions } = parsed.data;
  checkUnique(plan_configs, ({ id }) => id, "plan configuration IDs");
  checkUnique(plan_configs, ({ plan_id }) => plan_id, "plan configurations");
  checkUnique(subscriptions, ({ id }) => id, "subscription IDs");
  checkUnique(subscriptions, ({ order_id }) => order_id, "order IDs");
  checkUnique(subscriptions.filter((row) => row.payment_id), (row) =>
    JSON.stringify([row.payment_mode ?? defaultMode, row.payment_id]), "payment provider identifiers");

  return {
    counts: { plan_configs: plan_configs.length, subscriptions: subscriptions.length },
    statements: [
      ...plan_configs.map(({ price, features, is_active, updated_at, ...row }) => insert("plan_configs", {
        ...row, price_minor: price, features: features == null ? null : JSON.stringify(features),
        is_active: is_active ?? true, updated_at: updated_at ?? row.created_at,
      })),
      ...subscriptions.map(({ order_amount, paid_amount, payment_mode, ...row }) => insert("subscriptions", {
        ...row, order_amount_minor: order_amount, paid_amount_minor: paid_amount,
        payment_mode: payment_mode ?? defaultMode,
        expires_at: row.paid_at ? new Date(Date.parse(row.paid_at) + 30 * 86_400_000).toISOString() : null,
      })),
    ],
  };
}

await runImportCli(import.meta.url, prepareBillingImport);
