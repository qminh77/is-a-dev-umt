import { NextResponse } from "next/server";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { redeemAccountToken } from "@/lib/db/account-identity";
import { accountToken } from "@/lib/security/account-email";

const tokenRequest = z.object({ token: accountToken });

export async function POST(req: Request) {
  const body = tokenRequest.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid or expired verification link" }, { status: 400 });

  try {
    const verified = await redeemAccountToken(getD1(), body.data.token, { purpose: "verify-email" });
    if (!verified) return NextResponse.json({ error: "Invalid or expired verification link" }, { status: 400 });
    return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Email verification failed");
    return NextResponse.json({ error: "Verification is temporarily unavailable" }, { status: 503 });
  }
}
