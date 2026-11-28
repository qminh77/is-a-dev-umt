import { NextRequest, NextResponse } from "next/server";
import { brand } from "./lib/brand";

import { rejectsRequestOrigin } from "./lib/security/request-origin";
import { getDataWorker } from "./lib/db/data-worker-client";
import { requestIp } from "./lib/security/request-ip";

const SECURITY_HEADERS: Record<string, string> = {
  "X-DNS-Prefetch-Control": "on",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "X-XSS-Protection": "1; mode=block",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""} https://sdk.cashfree.com https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' blob: data: https:",
    "font-src 'self' https://fonts.gstatic.com",
    "connect-src 'self' https://api.cashfree.com https://sandbox.cashfree.com https://payments.cashfree.com https://payments-test.cashfree.com https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com https://payments.cashfree.com https://payments-test.cashfree.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; "),
};

export async function middleware(req: NextRequest) {
  const hosted = Boolean(process.env.CLOUDFLARE_DATA_URL);
  if (
    (hosted || process.env.NODE_ENV === "development") &&
    rejectsRequestOrigin(req, process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? brand.url, !hosted)
  ) {
    return NextResponse.json({ error: "CSRF validation failed" }, { status: 403 });
  }
  if (hosted && req.nextUrl.pathname.startsWith("/api/") && req.method !== "OPTIONS") {
    const ip = requestIp(req) ?? "unknown";
    try {
      const limit = await getDataWorker()!.json<{ allowed: boolean }>("/rate", { ip });
      if (!limit.allowed) return NextResponse.json({ error: "Too many requests" }, {
        status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" },
      });
    } catch {
      return NextResponse.json({ error: "Service temporarily unavailable" }, {
        status: 503, headers: { "Retry-After": "10", "Cache-Control": "no-store" },
      });
    }
  }

  const response = NextResponse.next();

  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
