import { NextResponse } from "next/server";
import { consumePhoneOtp, issuePhoneLoginGrant, phonePattern } from "@/lib/security/phone-login";
import { placeholderEmailForPhone } from "@/lib/sms";
import { getD1 } from "@/lib/db";
import { getOrCreatePhoneAccount } from "@/lib/db/account-identity";
import { getSettings } from "@/lib/settings-store";

export async function POST(request: Request) {
  try {
    const { phone, otp } = await request.json();

    if (typeof phone !== "string" || !phonePattern.test(phone) || typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { error: "Phone and OTP are required" },
        { status: 400 }
      );
    }

    if (!(await consumePhoneOtp(phone, otp))) {
      return NextResponse.json(
        { error: "Invalid or expired OTP" },
        { status: 400 }
      );
    }

    const account = await getOrCreatePhoneAccount(
      getD1(), phone, placeholderEmailForPhone(phone), (await getSettings()).registrationOpen === "true",
    );
    if (!account || account.is_active !== 1 || account.is_banned !== 0) {
      return NextResponse.json({ error: "Phone sign-in is unavailable for this account" }, { status: 403 });
    }

    const phoneToken = await issuePhoneLoginGrant(phone, account.id);
    return NextResponse.json({ success: true, phoneToken }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
