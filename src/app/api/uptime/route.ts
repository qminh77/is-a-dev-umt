import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { createMonitor, listMonitors } from "@/lib/db/uptime";
import { getUserId } from "@/lib/get-user-id";
import { monitorErrorResponse, monitorRequest } from "@/lib/monitor-request";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const data = await listMonitors(getD1(), userId);
  return NextResponse.json({ success: true, data });
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const body = monitorRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid monitor data" }, { status: 400 });
  try {
    const { subdomainId, ...fields } = body.data;
    const data = await createMonitor(getD1(), userId, subdomainId, fields);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return monitorErrorResponse(error);
  }
}
