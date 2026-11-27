"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LiquidChrome } from "@/components/ui/liquid-chrome";
import { TurnstileChallenge } from "@/components/turnstile";

export function VerifyEmailForm({ token }: { token?: string }) {
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(token ? "/api/auth/verify-email" : "/api/auth/verify-email/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(token ? { token } : { email, turnstileToken: challenge }),
      });
      const result = await res.json();
      if (!res.ok) {
        setError(result.error ?? "Verification is temporarily unavailable.");
      } else if (token) {
        window.location.replace("/auth/login");
      } else {
        setNotice(result.message);
      }
    } catch {
      setError("Verification is temporarily unavailable.");
    } finally {
      setLoading(false);
      setChallenge("");
      setResetKey((value) => value + 1);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <LiquidChrome baseColor={[0.05, 0.08, 0.12]} speed={0.5} amplitude={0.35} className="pointer-events-none absolute inset-0 opacity-30" />
      <Card className="relative w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 dark:bg-neutral-900">
            <Mail className="h-6 w-6" />
          </div>
          <CardTitle>{token ? "Verify your email" : "Check your email"}</CardTitle>
          <CardDescription>
            {token ? "Confirm your email address to activate your account."
              : "Follow the verification link in your inbox, or request a new link below."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit}>
            {!token && (
              <>
                <label htmlFor="verify-email" className="text-sm font-medium">Email</label>
                <Input id="verify-email" type="email" autoComplete="email" required maxLength={254}
                  value={email} onChange={(event) => setEmail(event.target.value)} />
                <TurnstileChallenge action="verify_email" onToken={setChallenge} resetKey={resetKey} />
              </>
            )}
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
            <Button type="submit" variant="primary" className="w-full" disabled={loading || (!token && !challenge)}>
              {loading ? "Working…" : token ? "Verify email" : "Resend verification link"}
            </Button>
          </form>
          <div className="mt-4 text-center text-sm">
            <Link href={token && error ? "/auth/verify" : "/auth/login"} className="underline">
              {token && error ? "Request a new link" : "Return to sign in"}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
