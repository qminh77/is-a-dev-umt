import type { NextRequest } from "next/server";
import { bulkDelete } from "@/lib/dns/bulk-delete-route";

export function POST(req: NextRequest) {
  return bulkDelete(req, "DOMAIN");
}
