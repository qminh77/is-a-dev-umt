import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { billingErrorResponse } from "@/lib/billing-http";
import { getD1 } from "@/lib/db";
import { readPlans, savePlan } from "@/lib/db/billing";

const change = z.object({
  planId: z.string().toUpperCase().pipe(z.enum(["BRONZE", "SILVER", "GOLD"])),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000),
  price: z.number().finite().min(0),
  features: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
  isActive: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  return NextResponse.json({ plans: await readPlans(getD1()) });
}

export async function PUT(req: Request) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const body = change.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid plan settings" }, { status: 400 });

  try {
    const { planId, ...fields } = body.data;
    await savePlan(getD1(), planId, fields);
    return NextResponse.json({ success: true });
  } catch (error) {
    return billingErrorResponse(error);
  }
}
