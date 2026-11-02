import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { createPasswordAccount } from "@/lib/db/account-identity";
import { getUserByEmail } from "@/lib/db/users";
import { accountEmail, accountPassword, sendAccountEmail } from "@/lib/security/account-email";
import { requireTurnstile } from "@/lib/security/turnstile";
import { getSettings } from "@/lib/settings-store";

const registration = z.object({
  email: accountEmail,
  name: z.string().trim().max(100).optional(),
  password: accountPassword,
  turnstileToken: z.string().max(2048).optional(),
});

export async function POST(req: Request) {
  const body = registration.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { success: false, error: "Enter a valid email and a password between 8 characters and 72 bytes." },
      { status: 400 },
    );
  }

  try {
    const { email, name, password, turnstileToken } = body.data;
    const rejected = await requireTurnstile(turnstileToken, "register");
    if (rejected) return rejected;
    if ((await getSettings()).registrationOpen !== "true") {
      return NextResponse.json({ success: false, error: "Registration is currently closed" }, { status: 403 });
    }

    if (await getUserByEmail(email)) {
      return NextResponse.json({ success: false, error: "Email already registered" }, { status: 409 });
    }
    const user = await createPasswordAccount(getD1(), {
      email, name: name || email.split("@")[0], password: await bcrypt.hash(password, 12),
    });
    if (!user) return NextResponse.json({ success: false, error: "Email already registered" }, { status: 409 });

    const sent = await sendAccountEmail(user, "verify-email").catch(() => false);
    return NextResponse.json({
      success: true,
      message: sent ? "Check your email for the verification link." : "Account created. Request a verification email to continue.",
      verificationEmailSent: sent,
      data: user,
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Registration failed");
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
