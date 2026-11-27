import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";
import { reportPriority, reportStatus, updateReport } from "@/lib/db/support";
import { notify } from "@/lib/notifications";
import { camelCaseKeys } from "@/lib/transform";

const updates = z.object({ status: reportStatus.optional(), priority: reportPriority.optional() })
  .refine(({ status, priority }) => status !== undefined || priority !== undefined);

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const input = updates.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid report changes" }, { status: 400 });

  const { id } = await params;
  const updated = await updateReport(getD1(), id, input.data);
  if (!updated) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  if (input.data.status) {
    await notify(updated.user_id, "report_status", { reportId: id, status: input.data.status }).catch(() => undefined);
  }
  return NextResponse.json({ report: camelCaseKeys(updated) });
}
