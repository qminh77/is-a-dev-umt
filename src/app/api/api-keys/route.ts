import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { createApiKey, listApiKeys } from "@/lib/db/api-key-store";
import { getUserById } from "@/lib/db/users";
import { generateApiKey } from "@/lib/utils";
import { logActivity } from "@/lib/activity";
import { getUserId } from "@/lib/get-user-id";
import { getPlan } from "@/lib/plans";
import { getEffectivePlanId } from "@/lib/subscription";
import { notify } from "@/lib/notifications";
import { apiKeyInput } from "@/lib/security/api-key-input";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  return NextResponse.json({ keys: await listApiKeys(getD1(), userId) },
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = apiKeyInput.safeParse(await req.json().catch(() => null));
  if (!body.success || (body.data.expiresAt && Date.parse(body.data.expiresAt) <= Date.now())) {
    return NextResponse.json({ error: "Invalid API key settings" }, { status: 400 });
  }
  const user = await getUserById(userId);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const plan = getPlan(await getEffectivePlanId(userId, user?.plan));

  const key = generateApiKey();
  const id = await createApiKey(getD1(), userId, key, plan.maxApiKeys, body.data);
  if (!id) {
    return NextResponse.json({ error: `API key limit (${plan.maxApiKeys}) reached.` }, { status: 429 });
  }

  await logActivity({
    userId,
    event: "API_KEY_CREATED",
    metadata: { keyId: id, name: body.data.name },
    ip: requestIp(req) ?? "",
    userAgent: req.headers.get("user-agent") ?? "",
  });
  await notify(userId, "api_key_created", { name: body.data.name }).catch(() => undefined);

  return NextResponse.json({ key }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
