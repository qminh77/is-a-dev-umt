import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserByEmail } from "@/lib/db/users";
import { accountEmail, sendAccountEmail } from "@/lib/security/account-email";
import { requireTurnstile } from "@/lib/security/turnstile";

const requestSchema = z.object({ email: accountEmail, turnstileToken: z.string().max(2048).optional() });

export async function POST(req: Request) {
  const body = requestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "A valid email is required" }, { status: 400 });

  try {
    const rejected = await requireTurnstile(body.data.turnstileToken, "verify_email");
    if (rejected) return rejected;
    const user = await getUserByEmail(body.data.email);
    if (user?.requires_email_verification && !user.email_verified && user.is_active && !user.is_banned) {
      await sendAccountEmail(user, "verify-email").catch(() => false);
    }
    return NextResponse.json({ message: "If the account needs verification, an email will arrive shortly." },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Verification email request failed");
    return NextResponse.json({ error: "Verification is temporarily unavailable" }, { status: 503 });
  }
}
