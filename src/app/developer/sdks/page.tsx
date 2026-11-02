"use client";

import { brand } from "@/lib/brand";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Copy, Check } from "lucide-react";

const sdks = [
  {
    name: "TypeScript / Node.js",
    install: `# From the repository
npm ci
npm run build:sdk

# After publication
npm install ${brand.sdkPackage}`,
    desc: "Use the TypeScript client for subdomains, DNS records, API keys, and webhooks.",
  },
  {
    name: "curl",
    install: `curl --fail-with-body "${brand.url}/api/subdomains" \\
  -H "Authorization: Bearer $UMT_API_KEY"`,
    desc: "List the subdomains available to your API key. Set UMT_API_KEY in your environment first.",
  },
];

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative group">
      <div className="absolute right-2 top-2 z-10">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => { navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-lg bg-neutral-900 p-4 text-sm text-neutral-100 dark:bg-black"><code>{code}</code></pre>
    </div>
  );
}

export default function SdksPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">SDKs & Libraries</h1>
        <p className="text-muted-foreground">Clients for the {brand.name} API.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {sdks.map((sdk) => (
          <Card key={sdk.name} className="sm:col-span-2 xl:col-span-1">
            <CardHeader>
              <CardTitle className="text-base">{sdk.name}</CardTitle>
              <CardDescription>{sdk.desc}</CardDescription>
            </CardHeader>
            <CardContent>
              <CodeBlock code={sdk.install} />
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-xs text-muted-foreground text-center">
        Browse the SDK source and report issues on{" "}
        <a href={brand.repository} className="text-primary underline underline-offset-4">GitHub</a>.
      </p>
    </div>
  );
}
