import { getUserById } from "@/lib/db/users";
import { getD1 } from "@/lib/db";
import { getDnsSummary } from "@/lib/db/dns-summary";
import { getOwnedSubdomain } from "@/lib/db/dns-store";
import { getPlan, getUpgradablePlans } from "@/lib/plans";
import { getActiveSubscription, checkPlanAccess } from "@/lib/subscription";

export interface ToolResult {
  success: boolean;
  data: unknown;
  error?: string;
}

export async function executeTool(
  userId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  try {
    switch (toolName) {
      case "get_user_info":
        return await getUserInfo(userId);
      case "list_subdomains":
        return await listSubdomains(userId, args);
      case "get_dns_records":
        return await getDnsRecords(userId, args);
      case "get_subscription":
        return await getSubscriptionInfo(userId);
      case "check_plan_access":
        return await checkPlanAccessTool(userId, args);
      default:
        return { success: false, data: null, error: `Unknown tool: ${toolName}` };
    }
  } catch {
    return { success: false, data: null, error: "The requested account information is unavailable" };
  }
}

async function getUserInfo(userId: string): Promise<ToolResult> {
  const user = await getUserById(userId);

  if (!user) return { success: false, data: null, error: "User not found" };

  const { subdomains: subdomainCount, records: dnsCount } = await getDnsSummary(userId);

  const plan = getPlan(user.plan);

  return {
    success: true,
    data: {
      id: user.id,
      email: user.email,
      plan: user.plan,
      planName: plan.name,
      maxSubdomains: plan.maxSubdomains,
      maxDnsRecords: plan.maxDnsRecords,
      subdomainCount: subdomainCount ?? 0,
      dnsRecordCount: dnsCount ?? 0,
      memberSince: user.created_at,
    },
  };
}

async function listSubdomains(
  userId: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const status = typeof args.status === "string" ? args.status : "";
  const { results } = await getD1().prepare(`
    SELECT id, name, status, created_at, updated_at FROM subdomains
    WHERE user_id = ? AND (? = '' OR status = ?)
    ORDER BY created_at DESC, id LIMIT 250
  `).bind(userId, status, status).all();
  return { success: true, data: results };
}

async function getDnsRecords(
  userId: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const subdomainId = args.subdomainId;
  if (typeof subdomainId !== "string" || !subdomainId) {
    return { success: false, data: null, error: "subdomainId is required" };
  }
  const db = getD1();
  const subdomain = await getOwnedSubdomain(db, userId, subdomainId);
  if (!subdomain) return { success: false, data: null, error: "Subdomain not found or access denied" };

  const { results } = await db.prepare(`
    SELECT d.id, d.type, d.name, d.content AS value, d.proxied, d.ttl, d.created_at, d.updated_at
    FROM dns_records d JOIN subdomains s ON s.id = d.subdomain_id
    WHERE d.subdomain_id = ? AND s.user_id = ?
    ORDER BY d.type, d.id LIMIT 2500
  `).bind(subdomainId, userId).all<{ proxied: number }>();
  return { success: true, data: results.map((result) => ({ ...result, proxied: Boolean(result.proxied) })) };
}

async function getSubscriptionInfo(userId: string): Promise<ToolResult> {
  const sub = await getActiveSubscription(userId);

  if (!sub) {
    const user = await getUserById(userId);

    return {
      success: true,
      data: {
        active: false,
        currentPlan: user?.plan ?? "BRONZE",
        message: "No active subscription. You are on the free plan.",
      },
    };
  }

  return {
    success: true,
    data: {
      active: true,
      plan: sub.plan,
      orderAmount: sub.order_amount,
      paidAmount: sub.paid_amount,
      paidAt: sub.paid_at,
      status: sub.status,
    },
  };
}

async function checkPlanAccessTool(
  userId: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const requiredPlan = (args.requiredPlan as string) ?? "BRONZE";
  const result = await checkPlanAccess(userId, requiredPlan);

  return {
    success: true,
    data: {
      ok: result.ok,
      error: result.error ?? null,
      requiredPlan,
      upgradablePlans: !result.ok
        ? getUpgradablePlans(requiredPlan).map((p) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            priceDisplay: p.priceDisplay,
          }))
        : [],
    },
  };
}
