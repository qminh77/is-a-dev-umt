import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { requireAdmin } from "@/lib/admin-auth-guard";
import { getD1 } from "@/lib/db";
import { contactStatus, createContact, listContactMessages, supportEmail, supportPage } from "@/lib/db/support";
import { getUserId } from "@/lib/get-user-id";
import { hashKey, takeRateLimit } from "@/lib/security/rate-limit";
import { camelCaseKeys } from "@/lib/transform";

const contactRequest = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().pipe(supportEmail),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(10000),
});
const filters = z.object({ status: contactStatus.optional(), page: supportPage });

export async function POST(req: NextRequest) {
  const body = contactRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid contact details" }, { status: 400 });

  const db = getD1();
  const ip = requestIp(req) ?? undefined;
  const limiter = await hashKey(`contact:${ip ?? "local"}`);
  if (!await takeRateLimit(db, limiter, 5, 900)) {
    return NextResponse.json({ error: "Too many contact submissions. Try again later." },
      { status: 429, headers: { "Retry-After": "900" } });
  }

  const userId = await getUserId(req);
  const contact = await createContact(db, { ...body.data, userId });
  if (!contact) return NextResponse.json({ error: "Unable to save the message" }, { status: 503 });
  await logActivity({
    userId: userId ?? undefined, type: "CONTACT_SENT", description: "Contact form submission",
    ip, userAgent: req.headers.get("user-agent") ?? undefined, metadata: { contactId: contact.id },
  });
  return NextResponse.json({ success: true, id: contact.id });
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.allowed) return auth.response;
  const input = filters.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return NextResponse.json({ error: "Invalid contact filters" }, { status: 400 });
  const { page, status } = input.data;
  const rows = await listContactMessages(getD1(), page, status);
  return NextResponse.json({ messages: camelCaseKeys(rows) }, { headers: { "Cache-Control": "no-store" } });
}
