import { getD1 } from "./db";
import { describeOrder, expireOwnedSubscriptions, findActiveOrder } from "./db/billing";
import { getUserById } from "./db/users";
import { getPlan, type PlanId } from "./plans";

export function sandboxEntitlementsEnabled() {
  return process.env.CASHFREE_ALLOW_SANDBOX_ENTITLEMENTS === "true";
}

export function checkoutEnabled() {
  return process.env.CASHFREE_CHECKOUT_ENABLED === "true";
}

export async function getActiveSubscription(userId: string) {
  const row = await findActiveOrder(getD1(), userId, sandboxEntitlementsEnabled());
  return row ? describeOrder(row) : null;
}

export async function getEffectivePlanId(userId: string, savedPlan?: string): Promise<PlanId> {
  const current = savedPlan === undefined ? (await getUserById(userId))?.plan : savedPlan;
  if (!current) return "BRONZE";
  const db = getD1();
  const includeTest = sandboxEntitlementsEnabled();
  const active = await findActiveOrder(db, userId, includeTest);
  const plan = active?.plan ?? "BRONZE";
  if (plan !== current) await expireOwnedSubscriptions(db, userId, includeTest);
  return plan;
}

export async function checkPlanAccess(userId: string, requiredPlan: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getUserById(userId);
  if (!user) return { ok: false, error: "User not found" };
  const plan = await getEffectivePlanId(userId, user.plan);
  if (getPlan(plan).priority >= getPlan(requiredPlan).priority) return { ok: true };
  return { ok: false, error: "Please upgrade your plan to access this feature." };
}
