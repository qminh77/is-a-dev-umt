import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { getNotificationPreferences, notificationPatch, setNotificationPreferences } from "@/lib/db/notification-preferences";
import { getUserId } from "@/lib/get-user-id";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const data = await getNotificationPreferences(getD1(), userId, true);
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = notificationPatch.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid notification preferences" }, { status: 400 });

  const data = await setNotificationPreferences(getD1(), userId, input.data);
  if (!data) return NextResponse.json({ error: "Unable to update notification preferences" }, { status: 503 });
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
