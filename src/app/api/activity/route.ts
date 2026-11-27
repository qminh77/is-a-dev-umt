import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/get-user-id";
import { activityPage, activityRows, countActivities } from "@/lib/db/activity-store";
import { camelCaseKeys } from "@/lib/transform";

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { page, limit } = activityPage(req.nextUrl.searchParams);
  const [data, total] = await Promise.all([activityRows(userId, page, limit), countActivities({ userId })]);

  return NextResponse.json({
    activities: camelCaseKeys(data),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
