import { NextRequest, NextResponse } from "next/server";
import { activityPage, adminActivityRows, countActivities } from "@/lib/db/activity-store";
import { requireAdmin } from "@/lib/admin-auth-guard";

const SECURITY_TYPES = ["SECURITY_EVENT", "LOGIN", "API_KEY_CREATED", "API_KEY_UPDATED", "API_KEY_DELETED"];

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;

  const { searchParams } = req.nextUrl;
  const { page, limit } = activityPage(searchParams);
  const filter = { types: SECURITY_TYPES, search: searchParams.get("search")?.trim().slice(0, 200) };
  const [data, total] = await Promise.all([adminActivityRows(filter, page, limit), countActivities(filter)]);

  return NextResponse.json({
    events: data.map(({ created_at, user_agent, ...row }) => ({
      ...row, createdAt: created_at, userAgent: user_agent,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
