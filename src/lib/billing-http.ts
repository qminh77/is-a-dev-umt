import { NextResponse } from "next/server";
import { BillingError } from "./db/billing";

export function billingErrorResponse(error: unknown) {
  if (error instanceof BillingError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error("Billing operation failed", error);
  return NextResponse.json({ error: "Billing is temporarily unavailable" }, { status: 503 });
}
