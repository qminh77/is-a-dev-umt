import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { getD1 } from "@/lib/db";
import { createReport, listReports, reportStatus, supportPage } from "@/lib/db/support";
import { getUserById } from "@/lib/db/users";
import { getUserId } from "@/lib/get-user-id";
import { camelCaseKeys } from "@/lib/transform";

const reportRequest = z.object({
  type: z.enum(["ISSUE", "BUG", "FEATURE_REQUEST", "OTHER"]).default("ISSUE"),
  subject: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(10000),
});
const filters = z.object({ status: reportStatus.optional(), page: supportPage });

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = reportRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid report" }, { status: 400 });

  const report = await createReport(getD1(), userId, body.data);
  if (!report) return NextResponse.json({ error: "Unable to save the report" }, { status: 503 });
  await logActivity({
    userId, type: "REPORT_SUBMITTED", description: "Report submitted",
    ip: requestIp(req) ?? undefined, userAgent: req.headers.get("user-agent") ?? undefined,
    metadata: { reportId: report.id, type: report.type },
  });
  return NextResponse.json({ success: true, id: report.id });
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const input = filters.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid report filters" }, { status: 400 });

  const user = await getUserById(userId);
  const isAdmin = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
  const { page, status } = input.data;
  const reports = await listReports(getD1(), page, status, isAdmin ? undefined : userId);
  return NextResponse.json({ reports: camelCaseKeys(reports) }, { headers: { "Cache-Control": "no-store" } });
}
