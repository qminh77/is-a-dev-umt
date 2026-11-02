import { NextRequest, NextResponse } from "next/server";
import { checkDnsPropagation } from "@/lib/cloudflare";
import { getD1 } from "@/lib/db";
import { getOwnedRecordName } from "@/lib/dns/records";
import { getUserId } from "@/lib/get-user-id";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(request);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const domain = await getOwnedRecordName(getD1(), userId, id);
  if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(await checkDnsPropagation(domain));
}
