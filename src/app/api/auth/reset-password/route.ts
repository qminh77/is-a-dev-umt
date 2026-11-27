import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserByEmail } from "@/lib/db/users";
import { accountEmail, sendAccountEmail } from "@/lib/security/account-email";
import { requireTurnstile } from "@/lib/security/turnstile";
import { isPlaceholderEmail } from "@/lib/sms";

const requestSchema = z.object({ email: accountEmail, turnstileToken: z.string().max(2048).optional() });

export async function POST(req: Request) {
  const body = requestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "A valid email is required" }, { status: 400 });

  try {
    const rejected = await requireTurnstile(body.data.turnstileToken, "reset_password");
    if (rejected) return rejected;
    const user = await getUserByEmail(body.data.email);
    if (user?.is_active && !user.is_banned && !isPlaceholderEmail(user.email)) {
      await sendAccountEmail(user, "reset-password").catch(() => false);
    }
    return NextResponse.json({ message: "If an account exists, a reset link has been sent." },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Password reset request failed");
    return NextResponse.json({ error: "Something went wrong. Try again later." }, { status: 500 });
  }
}
