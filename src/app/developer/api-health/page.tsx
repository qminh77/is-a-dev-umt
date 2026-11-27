"use client";

import { useEffect, useState } from "react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CheckCircle, Clock, Loader2, XCircle } from "lucide-react";

const endpoints = [
  { name: "Root domains", path: "/api/domains" },
  { name: "Subdomain management", path: "/api/subdomains" },
  { name: "Webhook configuration", path: "/api/webhooks" },
  { name: "API key management", path: "/api/api-keys" },
];

type EndpointCheck = typeof endpoints[number] & {
  status: "Available" | "Sign-in required" | "Unavailable";
  latency: number;
};

const badgeColors: Record<EndpointCheck["status"], string> = {
  Available: "text-green-600 border-green-600",
  "Sign-in required": "text-yellow-600 border-yellow-600",
  Unavailable: "text-red-600 border-red-600",
};

async function checkEndpoint(endpoint: typeof endpoints[number]): Promise<EndpointCheck> {
  const start = performance.now();
  let status: EndpointCheck["status"] = "Unavailable";
  try {
    const response = await fetch(endpoint.path, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (response.ok) status = "Available";
    if (response.status === 401 || response.status === 403) status = "Sign-in required";
    await response.body?.cancel();
  } catch {
    // Reports a network error or an expired check as unavailable.
  }
  return { ...endpoint, status, latency: Math.round(performance.now() - start) };
}

export default function ApiHealthPage() {
  const [results, setResults] = useState<EndpointCheck[] | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all(endpoints.map(checkEndpoint)).then((checks) => {
      if (active) setResults(checks);
    });
    return () => { active = false; };
  }, []);

  const unavailable = results?.some((endpoint) => endpoint.status === "Unavailable");
  const requiresSignIn = results?.some((endpoint) => endpoint.status === "Sign-in required");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">API Health</h1>
        <p className="text-muted-foreground">Current reachability and response time for selected API endpoints from your browser.</p>
      </div>

      <Card className={unavailable ? "border-red-500/30" : requiresSignIn ? "border-yellow-500/30" : "border-green-500/30"}>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Service Status</CardTitle>
            <CardDescription>
              {!results ? "Checking endpoints" : unavailable ? "Some endpoints are unavailable"
                : requiresSignIn ? "Sign in to check protected endpoints" : "All checked endpoints responded"}
            </CardDescription>
          </div>
          {!results ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
            : unavailable ? <XCircle className="h-5 w-5 text-red-500" aria-hidden="true" />
            : requiresSignIn ? <Clock className="h-5 w-5 text-yellow-500" aria-hidden="true" />
            : <CheckCircle className="h-5 w-5 text-green-500" aria-hidden="true" />}
        </CardHeader>
      </Card>

      {results && (
        <div className="space-y-3">
          {results.map((endpoint) => (
            <Card key={endpoint.path}>
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{endpoint.name}</p>
                    <Badge variant="outline" className={badgeColors[endpoint.status]}>{endpoint.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground font-mono">{endpoint.path}</p>
                </div>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{endpoint.latency} ms</span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
