import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { deleteWebhook, getWebhook, updateWebhook } from "@/lib/db/webhooks";
import { getUserId } from "@/lib/get-user-id";
import { validateWebhookTarget } from "@/lib/webhook-dispatch";
import { hookError, webhookPatch } from "@/lib/webhook-request";
import { webhookOptions } from "@/lib/webhooks";

type Context = { params: Promise<{ id: string }> };
const missing = () => NextResponse.json({ error: "Webhook not found" }, { status: 404 });

export async function GET(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const row = await getWebhook(getD1(), (await params).id, userId, !req.headers.has("authorization"));
  return row ? NextResponse.json(row, { headers: { "Cache-Control": "no-store" } }) : missing();
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const removed = await deleteWebhook(getD1(), (await params).id, userId);
  return removed ? NextResponse.json({ success: true }) : missing();
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = webhookPatch.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid webhook configuration" }, { status: 400 });
  try {
    const { url: address, active, regen_secret, ...fields } = input.data;
    const db = getD1();
    const url = address ? await validateWebhookTarget(db, userId, address, webhookOptions()) : undefined;
    const secret = regen_secret ? Array.from(crypto.getRandomValues(new Uint8Array(24)),
      (byte) => byte.toString(16).padStart(2, "0")).join("") : fields.secret;
    const updated = await updateWebhook(db, (await params).id, userId, {
      ...fields, url, secret, is_active: fields.is_active ?? active,
    });
    if (!updated) return missing();
    if (req.headers.has("authorization") && secret === undefined) updated.secret = null;
    return NextResponse.json(updated, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return hookError(error);
  }
}
