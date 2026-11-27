import Link from "next/link";
import { brand } from "@/lib/brand";
import { apiRequestsPerMinute } from "@/lib/security/api-limits";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const apiDocSections = [
  {
    title: "Authentication",
    content: "Protected API requests accept a bearer key in the Authorization header.\n\n```\nAuthorization: Bearer YOUR_API_KEY\n```\n\nKeys are managed from the API Keys section. Each key can be scoped to specific resources (subdomains, DNS, webhooks) with read or write access.",
  },
  {
    title: "Base URL",
    content: `\`\`\`\n${brand.url}\n\`\`\``,
  },
  {
    title: "Rate Limiting",
    content: `The Worker allows ${apiRequestsPerMinute} API requests per minute per client IP. Exceeding this returns 429 Too Many Requests and a Retry-After header.`,
  },
  {
    title: "Error Codes",
    content: "| Code | Description |\n|------|-------------|\n| 400 | Bad Request — malformed payload |\n| 401 | Unauthorized — invalid, missing, or out-of-scope API key |\n| 403 | Forbidden — account permissions prohibit the action |\n| 404 | Not Found |\n| 429 | Rate limit exceeded |\n| 500 | Internal server error |",
  },
];

export default function DeveloperApiDocs() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">API Documentation</h1>
        <p className="text-sm text-muted-foreground">Reference for the {brand.name} API</p>
      </div>

      {apiDocSections.map((section) => (
        <Card key={section.title}>
          <CardHeader>
            <CardTitle>{section.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap text-sm text-muted-foreground font-mono">{section.content}</pre>
          </CardContent>
        </Card>
      ))}

      <p className="text-xs text-muted-foreground">
        See request and response examples in the{" "}
        <Link href="/docs/api" className="text-primary underline underline-offset-4">API reference</Link>.
      </p>
    </div>
  );
}
