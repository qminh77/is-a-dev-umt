import { NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { readPlans } from "@/lib/db/billing";
import { PLANS } from "@/lib/plans";
import { checkoutEnabled } from "@/lib/subscription";

export const dynamic = "force-dynamic";

export async function GET() {
  const enabled = checkoutEnabled();
  try {
    const plans = (await readPlans(getD1())).filter((plan) => plan.id === "BRONZE" || (enabled && plan.isActive && plan.price >= 1));
    return NextResponse.json({ plans, checkoutEnabled: enabled });
  } catch {
    return NextResponse.json({ plans: [PLANS.BRONZE], checkoutEnabled: false });
  }
}
