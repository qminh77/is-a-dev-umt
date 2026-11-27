"use client";

import { brand } from "@/lib/brand";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Copy, Check } from "lucide-react";

const codeExamples = [
  {
    lang: "cURL",
    code: `curl --fail-with-body "${brand.url}/api/subdomains" \\
  -H "Authorization: Bearer $UMT_API_KEY"`,
  },
  {
    lang: "JavaScript",
    code: `const res = await fetch("${brand.url}/api/subdomains", {
  headers: { Authorization: \`Bearer \${process.env.UMT_API_KEY}\` },
});
if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
const { subdomains } = await res.json();`,
  },
  {
    lang: "TypeScript",
    code: `import { UmtClient } from "${brand.sdkPackage}";

const apiKey = process.env.UMT_API_KEY;
if (!apiKey) throw new Error("Set UMT_API_KEY");
const subdomains = await new UmtClient({ apiKey }).listSubdomains();`,
  },
  {
    lang: "Python",
    code: `import os
import requests

headers = {"Authorization": "Bearer " + os.environ["UMT_API_KEY"]}
res = requests.get("${brand.url}/api/subdomains", headers=headers, timeout=10)
res.raise_for_status()
subdomains = res.json()["subdomains"]`,
  },
];

export default function DeveloperExamples() {
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);

  const copyCode = (lang: string, code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedSnippet(lang);
    setTimeout(() => setCopiedSnippet(null), 2000);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Code Examples</h1>
        <p className="text-sm text-muted-foreground">List your subdomains with a key that has subdomains:read access. Set UMT_API_KEY in your terminal or server environment.</p>
      </div>

      {codeExamples.map((example) => (
        <Card key={example.lang}>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>{example.lang}</CardTitle>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => copyCode(example.lang, example.code)}
            >
              {copiedSnippet === example.lang ? (
                <Check className="h-4 w-4 text-green-500" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copiedSnippet === example.lang ? "Copied" : "Copy"}
            </Button>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-sm font-mono">{example.code}</pre>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
