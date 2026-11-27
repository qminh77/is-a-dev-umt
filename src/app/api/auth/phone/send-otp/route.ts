import { NextResponse } from "next/server";
import { brand } from "@/lib/brand";
import { discardPhoneOtp, issuePhoneOtp, phonePattern } from "@/lib/security/phone-login";
import { sendSms } from "@/lib/sms";
import { requireTurnstile } from "@/lib/security/turnstile";

export async function POST(request: Request) {
  try {
    const { phone, turnstileToken } = await request.json();

    if (typeof phone !== "string" || !phonePattern.test(phone)) {
      return NextResponse.json(
        { error: "Invalid phone number. Use E.164 format (e.g., +919999999999)" },
        { status: 400 }
      );
    }
    const rejected = await requireTurnstile(turnstileToken, "sms_otp");
    if (rejected) return rejected;

    const challenge = await issuePhoneOtp(phone);
    if (!challenge) {
      return NextResponse.json({ error: "Please wait before requesting another code." }, { status: 429 });
    }

    const sent = await sendSms(
      phone,
      `Your ${brand.name} verification code is: ${challenge.code}. This code expires in 5 minutes.`
    );

    if (!sent) {
      await discardPhoneOtp(phone, challenge.challengeId);
      return NextResponse.json(
        { error: "Failed to send SMS. Please try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
