import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { apiRequestsPerMinute } from "@/lib/security/api-limits";

export default function RateLimitsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Rate Limits</h1>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <CardTitle className="text-base">Worker API</CardTitle>
          <Badge variant="outline" className="text-xs font-mono">{apiRequestsPerMinute} requests per minute</Badge>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>The Worker applies this limit per client IP. Endpoints such as sign-in and webhook test delivery may have tighter limits.</p>
          <p>When a request returns <code>429</code>, wait for the time indicated by the <code>Retry-After</code> header before retrying.</p>
        </CardContent>
      </Card>
    </div>
  );
}
