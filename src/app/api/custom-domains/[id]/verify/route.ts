import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/get-user-id";
import { getD1 } from "@/lib/db";
import { CustomDomainError, verifyCustomDomain } from "@/lib/custom-domains";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = await getUserId(_req);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  try {
    await verifyCustomDomain(getD1(), id, userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof CustomDomainError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "DNS verification is temporarily unavailable" }, { status: 503 });
  }
}
