"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

type Turnstile = {
  render(container: HTMLElement, options: {
    sitekey: string;
    action: string;
    appearance: "interaction-only";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => void;
  }): string;
  remove(id: string): void;
  reset(id: string): void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

export function TurnstileChallenge({ action, onToken, resetKey }: {
  action: string;
  onToken: (token: string) => void;
  resetKey: number;
}) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useEffect(() => {
    const turnstile = window.turnstile;
    if (!ready || !turnstile || !container.current || !SITE_KEY) return;
    const id = turnstile.render(container.current, {
      sitekey: SITE_KEY,
      action,
      appearance: "interaction-only",
      callback(token) {
        setFailed(false);
        onToken(token);
      },
      "expired-callback": () => onToken(""),
      "error-callback"() {
        onToken("");
        setFailed(true);
      },
    });
    widget.current = id;
    return () => {
      turnstile.remove(id);
      widget.current = null;
    };
  }, [ready, action, onToken]);

  useEffect(() => {
    if (resetKey && widget.current) window.turnstile?.reset(widget.current);
  }, [resetKey]);

  return (
    <>
      {SITE_KEY && (
        <>
          <Script
            src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
            strategy="afterInteractive"
            onReady={() => setReady(true)}
            onError={() => setFailed(true)}
          />
          <div ref={container} />
        </>
      )}
      {(!SITE_KEY || failed) && (
        <p role="status" className="text-sm text-muted-foreground">Human verification is unavailable. Refresh to try again.</p>
      )}
    </>
  );
}
