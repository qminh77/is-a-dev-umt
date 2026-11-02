import "server-only";
import { brand } from "../brand";

export async function verifyTurnstile(token: unknown, action: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return "unavailable";
  if (typeof token !== "string" || !token || token.length > 2048) return "invalid";

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) return "unavailable";

    const result = await response.json() as { success?: boolean; action?: string; hostname?: string };
    const hostname = new URL(process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? brand.url).hostname;
    return result.success && result.action === action && result.hostname === hostname ? "valid" : "invalid";
  } catch {
    return "unavailable";
  }
}

export async function requireTurnstile(token: unknown, action: string): Promise<Response | null> {
  const result = await verifyTurnstile(token, action);
  if (result === "valid") return null;
  if (result === "unavailable") {
    return Response.json({ error: "Human verification is temporarily unavailable." }, { status: 503 });
  }
  return Response.json({ error: "Complete the human verification and try again." }, { status: 400 });
}
