import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDatabase } from "@/lib/db";
import { getUserByEmail, getUserById, users } from "@/lib/db/users";
import { getUserId } from "@/lib/get-user-id";
import { isPlaceholderEmail } from "@/lib/sms";
import { accountEmail, sendAccountEmail } from "@/lib/security/account-email";
import { consumePhoneOtp, phonePattern } from "@/lib/security/phone-login";

const profileUpdate = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: accountEmail.optional(),
  phone: z.string().trim().max(40).transform((phone) => phone.replace(/[\s-]/g, "")).optional(),
  phoneOtp: z.string().regex(/^\d{6}$/).optional(),
});

export async function PATCH(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = profileUpdate.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid profile information" }, { status: 400 });

  const user = await getUserById(userId);
  if (!user) return NextResponse.json({ error: "Account unavailable" }, { status: 404 });

  const { name, email, phone, phoneOtp } = body.data;
  const newEmail = email && email !== user.email ? email : undefined;
  const phoneChanged = phone !== undefined && (phone || null) !== user.phone;
  if (newEmail && !isPlaceholderEmail(user.email)) {
    return NextResponse.json({ error: "Only accounts without an email address can add one here" }, { status: 400 });
  }
  if (newEmail && await getUserByEmail(newEmail)) {
    return NextResponse.json({ error: "Email already in use" }, { status: 409 });
  }
  if (phoneChanged && !phone && isPlaceholderEmail(user.email)) {
    return NextResponse.json({ error: "Verify an email address before removing your phone" }, { status: 400 });
  }
  if (phoneChanged && phone) {
    if (!phonePattern.test(phone)) return NextResponse.json({ error: "Use an international phone number" }, { status: 400 });
    if (!phoneOtp || !(await consumePhoneOtp(phone, phoneOtp))) {
      return NextResponse.json({ error: "Verify the new phone number with the code sent by SMS" }, { status: 400 });
    }
  }

  try {
    const updated = await getDatabase().update(users).set({
      name,
      ...(phoneChanged ? { phone: phone || null } : {}),
      ...(newEmail ? { pending_email: newEmail } : {}),
      updated_at: new Date().toISOString(),
    }).where(and(eq(users.id, userId), eq(users.is_active, true), eq(users.is_banned, false))).returning({ id: users.id });
    if (!updated.length) return NextResponse.json({ error: "Account unavailable" }, { status: 404 });

    const verificationEmailSent = newEmail
      ? await sendAccountEmail({ id: userId, email: newEmail }, "verify-email").catch(() => false)
      : undefined;
    return NextResponse.json({ success: true, verificationEmailSent });
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(String(error.cause ?? error))) {
      return NextResponse.json({ error: "Phone number already in use" }, { status: 409 });
    }
    console.error("Profile update failed");
    return NextResponse.json({ error: "Profile update failed" }, { status: 500 });
  }
}
