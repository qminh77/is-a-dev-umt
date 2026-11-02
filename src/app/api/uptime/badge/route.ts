import { NextRequest, NextResponse } from "next/server";
import { getD1 } from "@/lib/db";
import { getPublicMonitorStatus } from "@/lib/db/uptime";

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id || id.length > 128) return new NextResponse("Invalid id", { status: 400 });
  const monitor = await getPublicMonitorStatus(getD1(), id);
  const status = monitor?.last_status ?? "UNKNOWN";
  const percentage = monitor?.uptime_percentage ?? 100;
  const color = status === "UP" ? "#22c55e" : status === "DOWN" ? "#ef4444" : "#a3a3a3";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="22"><rect rx="3" width="140" height="22" fill="#555"/><rect rx="3" x="69" width="71" height="22" fill="${color}"/><text x="5" y="15" font-family="monospace" font-size="12" fill="#fff">uptime</text><text x="73" y="15" font-family="monospace" font-size="12" fill="#fff">${percentage}%</text></svg>`;
  return new NextResponse(svg, { headers: {
    "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff",
  } });
}
