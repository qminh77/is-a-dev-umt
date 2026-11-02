"use client";

import { brand } from "@/lib/brand";
import { useState, useEffect } from "react";

const languages = [
  { id: "node", label: "TypeScript / Node.js" },
  { id: "curl", label: "curl" },
] as const;

type Lang = (typeof languages)[number]["id"];

const examples: Record<Lang, { title: string; code: string }[]> = {
  node: [
    { title: "From the repository", code: "npm ci\nnpm run build:sdk" },
    { title: "After publication", code: `npm install ${brand.sdkPackage}` },
  ],
  curl: [{ title: "", code: "curl --version" }],
};

const initExamples: Record<Lang, string> = {
  node: `import { UmtClient } from "${brand.sdkPackage}";

const apiKey = process.env.UMT_API_KEY;
if (!apiKey) throw new Error("Set UMT_API_KEY");

const client = new UmtClient({ apiKey });`,
  curl: `BASE="${brand.url}"
# Set UMT_API_KEY in your environment before making requests.`,
};

const claimExamples: Record<Lang, string> = {
  node: `const subdomain = await client.createSubdomain({
  name: "my-project",
  type: "CNAME",
  target: "my-project.example.net",
});

console.log(subdomain.fullDomain);`,
  curl: `curl --fail-with-body "$BASE/api/subdomains" \\
  -H "Authorization: Bearer $UMT_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"my-project","type":"CNAME","target":"my-project.example.net"}'`,
};

const listExamples: Record<Lang, string> = {
  node: `const subdomains = await client.listSubdomains();

for (const subdomain of subdomains) {
  console.log(subdomain.fullDomain, subdomain.status);
}`,
  curl: `curl --fail-with-body "$BASE/api/subdomains" \\
  -H "Authorization: Bearer $UMT_API_KEY"`,
};

const dnsExamples: Record<Lang, string> = {
  node: `const record = await client.createDnsRecord({
  subdomainId: subdomain.id,
  type: "A",
  name: "www",
  content: "192.0.2.10",
});

console.log(record.id);`,
  curl: `curl --fail-with-body "$BASE/api/dns" \\
  -H "Authorization: Bearer $UMT_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"subdomainId":"YOUR_SUBDOMAIN_ID","type":"A","name":"www","content":"192.0.2.10"}'`,
};

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="absolute right-3 top-3 cursor-pointer rounded-md border border-border bg-muted px-2 py-1 text-xs text-muted-foreground opacity-0 transition-all duration-200 group-hover:opacity-100 hover:bg-card hover:text-foreground"
    >
      {copied ? "Copied!" : "Copy"}
    </button>
  );
}

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="group relative rounded-xl border border-border bg-card p-4">
      <pre className="overflow-x-auto text-sm leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
      <CopyButton text={code} />
    </div>
  );
}

function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-sm text-foreground">
      {children}
    </code>
  );
}

export default function SdkDocsPage() {
  const [lang, setLang] = useState<Lang>("node");

  useEffect(() => {
    document.title = `SDK & API Reference — ${brand.name}`;
  }, []);

  return (
    <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
      <div className="space-y-4">
        <h1 className="display-lg">SDK Reference</h1>
        <p className="text-lg text-muted-foreground">
          Integrate {brand.name} into your own applications with the TypeScript SDK or call the same API directly with curl.
        </p>
      </div>

      <section className="section-pad">
        <h2 className="display-sm">Installation</h2>
        <p className="mt-4 text-muted-foreground">
          Choose a client.
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          {languages.map((opt) => (
            <button
              key={opt.id}
              onClick={() => setLang(opt.id)}
              className={`cursor-pointer rounded-lg border px-4 py-2 text-sm font-medium transition-all duration-200 ${
                lang === opt.id
                  ? "border-primary bg-primary-muted text-primary shadow-sm"
                  : "border-border bg-card text-muted-foreground hover:border-gray-300 hover:text-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-3">
          {examples[lang].map((m) => (
            <div key={m.title}>
              {m.title && (
                <p className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {m.title}
                </p>
              )}
              <CodeBlock code={m.code} />
            </div>
          ))}
        </div>
      </section>

      <section className="section-pad">
        <h2 className="display-sm">Client Initialization</h2>
        <p className="mt-4 text-muted-foreground">
          Create a client instance with your API key. Generate one from your{" "}
          <a href="/dashboard/api-keys" className="text-primary underline underline-offset-2">
            dashboard
          </a>
          .
        </p>
        <CodeBlock code={initExamples[lang]} />
      </section>

      <section className="section-pad">
        <h2 className="display-sm">Claim a Subdomain</h2>
        <p className="mt-4 text-muted-foreground">
          Reserve a free subdomain and point it to your target. The response includes the full domain name and current status.
        </p>
        <CodeBlock code={claimExamples[lang]} />
      </section>

      <section className="section-pad">
        <h2 className="display-sm">List Subdomains</h2>
        <p className="mt-4 text-muted-foreground">
          Retrieve all subdomains registered to your account.
        </p>
        <CodeBlock code={listExamples[lang]} />
      </section>

      <section className="section-pad">
        <h2 className="display-sm">Manage DNS Records</h2>
        <p className="mt-4 text-muted-foreground">
          Add DNS records to a subdomain. Supported types: <InlineCode>A</InlineCode>,{" "}
          <InlineCode>AAAA</InlineCode>, <InlineCode>CNAME</InlineCode>,{" "}
          <InlineCode>TXT</InlineCode>, <InlineCode>MX</InlineCode>,{" "}
          <InlineCode>SRV</InlineCode>, <InlineCode>CAA</InlineCode>.
        </p>
        <CodeBlock code={dnsExamples[lang]} />
        <p className="mt-3 text-sm text-muted-foreground">
          Use <InlineCode>updateDnsRecord</InlineCode> and <InlineCode>deleteDnsRecord</InlineCode>{" "}
          to modify or remove records by ID.
        </p>
      </section>
    </div>
  );
}
