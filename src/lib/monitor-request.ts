import { NextResponse } from "next/server";
import { z } from "zod";
import { MonitorError } from "./db/uptime";

const label = z.string().trim().min(1).max(160);
const url = z.string().trim().min(1).max(2048);
const interval = z.number().int().min(1).max(1440);
const timeout = z.number().int().min(1).max(120);

export const monitorRequest = z.object({
  subdomainId: z.string().min(1).max(128),
  label, url, checkInterval: interval.default(5), timeout: timeout.default(30),
});

const patchRequest = z.strictObject({
  label: label.optional(), url: url.optional(),
  check_interval: interval.optional(), timeout: timeout.optional(), is_active: z.boolean().optional(),
  checkInterval: interval.optional(), isActive: z.boolean().optional(),
}).transform(({ checkInterval, isActive, ...fields }) => ({
  ...fields, check_interval: fields.check_interval ?? checkInterval, is_active: fields.is_active ?? isActive,
}));

export async function readMonitorPatch(request: Request) {
  const raw = await request.text();
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new MonitorError(400, "Invalid monitor changes");
  }
  const toggled = z.strictObject({ toggle: z.boolean().optional() }).safeParse(parsed);
  if (toggled.success) return undefined;
  const fields = patchRequest.safeParse(parsed);
  if (!fields.success) throw new MonitorError(400, "Invalid monitor changes");
  return fields.data;
}

export function monitorErrorResponse(error: unknown) {
  if (error instanceof MonitorError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  console.error("Uptime operation failed", error);
  return NextResponse.json({ success: false, error: "The uptime service is temporarily unavailable" }, { status: 503 });
}
