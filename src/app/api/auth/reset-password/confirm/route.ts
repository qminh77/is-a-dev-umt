import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getD1 } from "@/lib/db";
import { hasAccountToken, redeemAccountToken } from "@/lib/db/account-identity";
import { accountPassword, accountToken } from "@/lib/security/account-email";

const resetSchema = z.object({ token: accountToken, password: accountPassword });

export async function POST(req: Request) {
  const body = resetSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "A valid token and a password between 8 characters and 72 bytes are required." }, { status: 400 });
  }
  const { token, password } = body.data;
  const invalid = () => NextResponse.json({ error: "Invalid or expired reset token" }, { status: 400 });

  try {
    const db = getD1();
    if (!(await hasAccountToken(db, token, "reset-password"))) return invalid();
    const changed = await redeemAccountToken(db, token, { purpose: "reset-password", password: await bcrypt.hash(password, 12) });
    if (!changed) return invalid();
    return NextResponse.json({ message: "Password reset successfully" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Password reset confirmation failed");
    return NextResponse.json({ error: "Something went wrong. Try again later." }, { status: 500 });
  }
}
