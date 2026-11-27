import { NextRequest, NextResponse } from "next/server";
import { AccountDeletionError } from "@/lib/db/account-deletion";
import { getUserId } from "@/lib/get-user-id";
import { deleteUserAccount } from "@/lib/user-account";

export async function DELETE(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    await deleteUserAccount(userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof AccountDeletionError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Account cleanup needs retry", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Account cleanup is temporarily unavailable. Retry to continue." }, { status: 503 });
  }
}
