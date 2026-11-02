import { brand } from "@/lib/brand";
import { apiRequestsPerMinute } from "@/lib/security/api-limits";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `API Reference — ${brand.name}`,
  description:
    `Complete API reference for the ${brand.name} REST API. Claim your corner, manage DNS records, and automate everything programmatically.`,
};

const sampleSubdomain = {
  id: "YOUR_SUBDOMAIN_ID", name: "my-project", fullDomain: `my-project.${brand.domain}`,
  type: "CNAME", target: "my-project.example.net", status: "ACTIVE",
};
const sampleRecord = {
  id: "YOUR_RECORD_ID", type: "A", name: `www.my-project.${brand.domain}`,
  content: "192.0.2.10", ttl: 300, proxied: false, status: "ACTIVE",
};
const json = (value: unknown) => JSON.stringify(value, null, 2);

const endpoints = [
  {
    method: "POST", path: "/api/subdomains", auth: "subdomains:write", desc: "Create a subdomain",
    body: json({ name: sampleSubdomain.name, type: sampleSubdomain.type, target: sampleSubdomain.target, domain: brand.domain }),
    resp: json({ subdomain: sampleSubdomain }),
  },
  {
    method: "GET", path: "/api/subdomains", auth: "subdomains:read", desc: "List your subdomains",
    resp: json({ subdomains: [sampleSubdomain] }),
  },
  {
    method: "GET", path: "/api/subdomains/[id]", auth: "subdomains:read", desc: "Get a subdomain and its DNS records",
    resp: json({ subdomain: { ...sampleSubdomain, dnsRecords: [sampleRecord] } }),
  },
  {
    method: "DELETE", path: "/api/subdomains/[id]", auth: "subdomains:write", desc: "Release a subdomain and remove its records",
    resp: json({ success: true }),
  },
  {
    method: "POST", path: "/api/dns", auth: "dns:write", desc: "Create a managed DNS record",
    body: json({ subdomainId: sampleSubdomain.id, type: sampleRecord.type, name: "www", content: sampleRecord.content, ttl: sampleRecord.ttl }),
    resp: json({ record: sampleRecord }),
  },
  {
    method: "PATCH", path: "/api/dns/[id]", auth: "dns:write", desc: "Update a DNS record",
    body: json({ content: "192.0.2.20" }),
    resp: json({ record: { ...sampleRecord, content: "192.0.2.20" } }),
  },
  {
    method: "DELETE", path: "/api/dns/[id]", auth: "dns:write", desc: "Delete a DNS record",
    resp: json({ success: true }),
  },
];

function InlineCode({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-sm text-foreground">
      {children}
    </code>
  );
}

export default function ApiDocsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="space-y-4">
            <h1 className="display-lg">API Reference</h1>
            <p className="text-lg text-muted-foreground">
              The {brand.name} REST API lets you claim your corner, manage subdomains, and configure DNS
              records — all from the comfort of your terminal. Include your API key in the{" "}
              <InlineCode>Authorization</InlineCode> header for authenticated requests.
            </p>
          </div>

          <section className="section-pad">
            <h2 className="display-sm">Authentication</h2>
            <pre className="mt-4 overflow-x-auto rounded-xl border border-border bg-card p-4 text-sm leading-relaxed text-foreground">
              <code>{`curl -s ${brand.url}/api/subdomains \\
  -H "Authorization: Bearer <your-api-key>"`}</code>
            </pre>
            <p className="mt-3 text-sm text-muted-foreground">
              Generate an API key from your dashboard under <strong>API Keys</strong>. Keep your key
              secret — anyone with it can manage your subdomains.
            </p>
          </section>

          <section className="section-pad">
            <h2 className="display-sm">Base URL</h2>
            <div className="mt-4 rounded-xl border border-border bg-card p-4">
              <code className="text-sm text-foreground">{brand.url}</code>
            </div>
          </section>

          <section className="section-pad">
            <h2 className="display-sm">Errors</h2>
            <p className="mt-4 text-muted-foreground">
              The API returns conventional HTTP status codes:
            </p>
            <div className="mt-3 overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-card">
                    <th className="px-5 py-3.5 text-left font-semibold text-foreground">Code</th>
                    <th className="px-5 py-3.5 text-left font-semibold text-foreground">Meaning</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { code: "200", meaning: "Success" },
                    { code: "400", meaning: "Bad request — invalid input" },
                    { code: "401", meaning: "Unauthorized — missing or invalid API key" },
                    { code: "403", meaning: "Forbidden — insufficient permissions" },
                    { code: "404", meaning: "Not found" },
                    { code: "429", meaning: "Rate limit exceeded" },
                  ].map((e) => (
                    <tr key={e.code} className="border-b border-border last:border-0">
                      <td className="px-5 py-3.5 font-mono text-foreground">{e.code}</td>
                      <td className="px-5 py-3.5 text-muted-foreground">{e.meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="section-pad">
            <h2 className="display-sm">Endpoints</h2>
            <div className="mt-4 space-y-8">
              {endpoints.map((ep) => (
                <div key={ep.path} className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="rounded-md bg-primary/10 px-2.5 py-1 font-mono text-xs font-medium text-primary">
                      {ep.method}
                    </span>
                    <code className="font-mono text-base text-foreground">{ep.path}</code>
                    <span className="ml-auto text-sm text-muted-foreground">{ep.desc}</span>
                  </div>

                  <div className="rounded-xl border border-border bg-card">
                    {ep.body && (
                      <div className="border-b border-border p-5">
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Request Body
                        </p>
                        <pre className="overflow-x-auto text-sm leading-relaxed text-foreground">
                          <code>{ep.body}</code>
                        </pre>
                      </div>
                    )}
                    {ep.auth && (
                      <div className="border-b border-border p-5">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Auth
                        </p>
                        <code className="text-sm text-foreground">{ep.auth}</code>
                      </div>
                    )}
                    <div className="p-5">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Response
                      </p>
                      <pre className="overflow-x-auto text-sm leading-relaxed text-foreground">
                        <code>{ep.resp}</code>
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="section-pad">
            <h2 className="display-sm">Rate Limiting</h2>
            <p className="mt-4 leading-relaxed text-muted-foreground">
              API requests are rate limited to {apiRequestsPerMinute} requests per minute per client IP. Exceeding this
              limit returns a <InlineCode>429</InlineCode> status.
            </p>
          </section>
        </div>
  );
}
