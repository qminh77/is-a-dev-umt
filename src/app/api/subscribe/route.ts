import { requestIp } from "@/lib/security/request-ip";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/activity";
import { getD1 } from "@/lib/db";
import { createContact, supportEmail } from "@/lib/db/support";
import { hashKey, takeRateLimit } from "@/lib/security/rate-limit";

const subscription = z.object({ email: z.string().trim().pipe(supportEmail) });

export async function POST(req: NextRequest) {
  const input = subscription.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Valid email is required" }, { status: 400 });

  const db = getD1();
  const ip = requestIp(req) ?? undefined;
  if (!await takeRateLimit(db, await hashKey(`newsletter:${ip ?? "local"}`), 5, 900)) {
    return NextResponse.json({ error: "Too many requests. Try again later." },
      { status: 429, headers: { "Retry-After": "900" } });
  }

  const { email } = input.data;
  const contact = await createContact(db, {
    email, name: email, subject: "Newsletter Subscription", message: "Newsletter subscription via email capture form",
  });
  if (!contact) return NextResponse.json({ error: "Unable to save the request" }, { status: 503 });
  await logActivity({
    type: "CONTACT_SENT", description: "Newsletter subscription", ip,
    userAgent: req.headers.get("user-agent") ?? undefined, metadata: { contactId: contact.id },
  });
  return NextResponse.json({ success: true });
}
