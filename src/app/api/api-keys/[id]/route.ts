import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { deleteApiKey, updateApiKey } from "@/lib/db/api-key-store";
import { getUserId } from "@/lib/get-user-id";
import { logActivity } from "@/lib/activity";
import { apiKeyInput } from "@/lib/security/api-key-input";

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = apiKeyInput.partial().safeParse(await req.json().catch(() => null));
  if (!body.success || (body.data.expiresAt && Date.parse(body.data.expiresAt) <= Date.now())) {
    return NextResponse.json({ error: "Invalid API key settings" }, { status: 400 });
  }
  const { id } = await params;
  if (!(await updateApiKey(getD1(), userId, id, body.data))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await logActivity({
    userId, event: "API_KEY_UPDATED", metadata: { keyId: id },
    ip: requestIp(req) ?? "", userAgent: req.headers.get("user-agent") ?? "",
  });
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const deleted = await deleteApiKey(getD1(), userId, id);
  if (!deleted) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await logActivity({
    userId, event: "API_KEY_DELETED", metadata: { keyId: id, name: deleted.name },
    ip: requestIp(req) ?? "", userAgent: req.headers.get("user-agent") ?? "",
  });
  return NextResponse.json({ success: true });
}
