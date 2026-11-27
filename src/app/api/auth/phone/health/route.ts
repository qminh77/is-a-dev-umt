import { NextResponse } from "next/server";
import { isSmsAvailable } from "@/lib/sms";

export async function GET() {
  return NextResponse.json({ available: await isSmsAvailable() });
}
