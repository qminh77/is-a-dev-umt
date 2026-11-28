import { requestIp } from "@/lib/security/request-ip";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { createDnsBatchProvider } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { getUserId } from "@/lib/get-user-id";
import { dnsErrorResponse } from "./route-error";
import { removeDnsSelection } from "./subdomain-changes";

const payload = z.object({
  ids: z.array(z.string().min(1).max(128)).min(1).max(2500)
    .transform((items) => Array.from(new Set(items))),
});

export async function bulkDelete(req: NextRequest, kind: "DOMAIN" | "RECORD") {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = payload.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid ids array" }, { status: 400 });

  const { ids } = body.data;
  try {
    const result = await removeDnsSelection(getD1(), createDnsBatchProvider(), userId, kind, ids);
    if (result.missing.length) {
      return NextResponse.json({ error: "Some resources not found", missing: result.missing }, { status: 404 });
    }
    if (result.completed.length) {
      await logActivity({
        userId,
        event: kind === "DOMAIN" ? "SUBDOMAIN_BULK_DELETED" : "DNS_BULK_DELETED",
        metadata: { ids: result.completed, count: result.completed.length },
        ip: requestIp(req) ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });
    }
    if (result.failed) {
      const failure = dnsErrorResponse(result.failed);
      const { error } = await failure.json() as { error: string };
      const done = new Set(result.deleted);
      return NextResponse.json({ error, deleted: result.deleted.length,
        remaining: ids.filter((id) => !done.has(id)) }, { status: failure.status });
    }
    return NextResponse.json({ success: true, deleted: result.deleted.length });
  } catch (error) {
    return dnsErrorResponse(error);
  }
}
