import type { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getD1 } from "@/lib/db";
import { findApiKeyOwner } from "@/lib/db/api-key-store";

function apiKeyScope(req: NextRequest): string | undefined {
  const path = req.nextUrl.pathname;
  const resource = path.split("/")[2];
  if (!["subdomains", "dns", "webhooks"].includes(resource)) return undefined;
  const issuesCertificate = path.endsWith("/ownership-certificate") && !req.nextUrl.searchParams.has("cert");
  const read = ["GET", "HEAD"].includes(req.method) && !issuesCertificate;
  return `${resource}:${read ? "read" : "write"}`;
}

export function authenticateApiKey(key: string, scope?: string) {
  return findApiKeyOwner(getD1(), key, scope);
}

export async function getUserId(req: NextRequest): Promise<string | null> {
  const authHeader = req.headers.get("authorization") ?? "";
  if (authHeader) {
    const bearer = /^Bearer (\S+)$/i.exec(authHeader);
    return bearer ? authenticateApiKey(bearer[1], apiKeyScope(req)) : null;
  }
  return (await getServerSession(authOptions))?.user?.id ?? null;
}
