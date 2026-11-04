import { checkHostedMonitor } from "@/lib/hosted-checks";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";
import { MonitorError, updateMonitor } from "@/lib/db/uptime";
import { monitorErrorResponse } from "@/lib/monitor-request";

type Context = { params: Promise<{ id: string }> };

async function run({ params }: Context, action: "toggle" | "check") {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  try {
    const { id } = await params;
    const db = getD1();
    const owner = await db.prepare(`
      SELECT s.user_id FROM uptime_monitors m JOIN subdomains s ON s.id = m.subdomain_id WHERE m.id = ?
    `).bind(id).first<string>("user_id");
    if (!owner) throw new MonitorError(404, "Monitor not found");
    if (action === "toggle") {
      await updateMonitor(db, owner, id);
      return NextResponse.json({ success: true });
    }
    const { check, recentChecks } = await checkHostedMonitor(db, owner, id);
    return NextResponse.json({ success: true, check, recentChecks });
  } catch (error) {
    return monitorErrorResponse(error);
  }
}

export function PATCH(_req: Request, context: Context) {
  return run(context, "toggle");
}

export function POST(_req: Request, context: Context) {
  return run(context, "check");
}
