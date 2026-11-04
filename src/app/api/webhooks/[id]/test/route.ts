import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { getWebhookDestination } from "@/lib/db/webhooks";
import { getUserId } from "@/lib/get-user-id";
import { hashKey, takeRateLimit } from "@/lib/security/rate-limit";
import { testHostedWebhook } from "@/lib/hosted-checks";
import { hookError } from "@/lib/webhook-request";
import { webhookOptions } from "@/lib/webhooks";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const db = getD1();
    const { id } = await params;
    const endpoint = await getWebhookDestination(db, id, userId);
    if (!endpoint) return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
    if (!await takeRateLimit(db, await hashKey(`webhook-test:${userId}`), 5, 60)) {
      return NextResponse.json({ error: "Too many test deliveries" }, { status: 429 });
    }
    return NextResponse.json(await testHostedWebhook(db, userId, id, webhookOptions()));
  } catch (error) {
    return hookError(error);
  }
}
