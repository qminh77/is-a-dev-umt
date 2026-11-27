import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { createWebhook, listWebhooks } from "@/lib/db/webhooks";
import { getUserId } from "@/lib/get-user-id";
import { getActiveSubscription } from "@/lib/subscription";
import { validateWebhookTarget } from "@/lib/webhook-dispatch";
import { hookError, newWebhook } from "@/lib/webhook-request";
import { webhookOptions } from "@/lib/webhooks";

async function planLimit(userId: string) {
  const order = await getActiveSubscription(userId);
  return order?.plan === "GOLD" ? 20 : order?.plan === "SILVER" ? 5 : 0;
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const [webhooks, limit] = await Promise.all([
      listWebhooks(getD1(), userId, !req.headers.has("authorization")), planLimit(userId),
    ]);
    return NextResponse.json({ webhooks, total: webhooks.length, limit }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return hookError(error);
  }
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = newWebhook.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid webhook configuration" }, { status: 400 });
  try {
    const db = getD1();
    const limit = await planLimit(userId);
    if (!limit) return NextResponse.json({ error: "Webhooks are not available on your plan" }, { status: 403 });
    const url = await validateWebhookTarget(db, userId, input.data.url, webhookOptions());
    const row = await createWebhook(db, userId, { ...input.data, url }, limit);
    if (!row) return NextResponse.json({ error: `You have reached the maximum of ${limit} webhooks` }, { status: 403 });
    return NextResponse.json(row, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return hookError(error);
  }
}
