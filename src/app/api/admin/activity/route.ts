import { NextRequest, NextResponse } from "next/server";
import { activityPage, adminActivityRows, countActivities } from "@/lib/db/activity-store";
import { requireAdmin } from "@/lib/admin-auth-guard";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { searchParams } = req.nextUrl;
  const { page, limit } = activityPage(searchParams);
  const eventType = searchParams.get("type")?.slice(0, 64);
  const filter = { types: eventType ? [eventType] : undefined };
  const [data, total] = await Promise.all([adminActivityRows(filter, page, limit), countActivities(filter)]);

  return NextResponse.json({
    activities: data.map(({ created_at, user_agent, ...row }) => ({
      ...row, createdAt: created_at, userAgent: user_agent,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
