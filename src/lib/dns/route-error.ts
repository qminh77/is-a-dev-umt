import { NextResponse } from "next/server";
import { DnsOperationError } from "./lease";

export function dnsErrorResponse(error: unknown) {
  if (error instanceof DnsOperationError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("DNS operation failed to synchronize", error);
  return NextResponse.json({ error: "DNS service is temporarily unavailable. Retry shortly." }, { status: 502 });
}
