import { checkHostedMonitor } from "@/lib/hosted-checks";
import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { deleteMonitor, updateMonitor } from "@/lib/db/uptime";
import { getUserId } from "@/lib/get-user-id";
import { monitorErrorResponse, readMonitorPatch } from "@/lib/monitor-request";
import { notify } from "@/lib/notifications";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    await deleteMonitor(getD1(), userId, (await params).id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return monitorErrorResponse(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const fields = await readMonitorPatch(req);
    await updateMonitor(getD1(), userId, (await params).id, fields ? {
      label: fields.label, url: fields.url, checkInterval: fields.check_interval,
      timeout: fields.timeout, isActive: fields.is_active,
    } : undefined);
    return NextResponse.json({ success: true, ...(fields ? { fields } : {}) });
  } catch (error) {
    return monitorErrorResponse(error);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const { check, domain, recentChecks } = await checkHostedMonitor(getD1(), userId, (await params).id);
    if (check.status === "DOWN") {
      await notify(userId, "subdomain_down", {
        ...domain, statusCode: check.statusCode ?? 0, checkedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }
    return NextResponse.json({ success: true, check, recentChecks });
  } catch (error) {
    return monitorErrorResponse(error);
  }
}
