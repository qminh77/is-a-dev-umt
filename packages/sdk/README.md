# @is-a-dev-umt/sdk

TypeScript client for the [is-a-dev-umt API](https://umt.media/docs/api). Build from the repository with `npm ci` and `npm run build:sdk`. After publication, install with `npm install @is-a-dev-umt/sdk`.

Create an API key in **Dashboard → API Keys**. Set it in a server or local environment as `UMT_API_KEY`.

```ts
import { UmtClient } from "@is-a-dev-umt/sdk";

const apiKey = process.env.UMT_API_KEY;
if (!apiKey) throw new Error("Set UMT_API_KEY");

const api = new UmtClient({ apiKey });

const subdomains = await api.listSubdomains();
const subdomain = await api.createSubdomain({
  name: "my-project",
  type: "CNAME",
  target: "my-project.example.net",
});

const record = await api.createDnsRecord({
  subdomainId: subdomain.id,
  type: "A",
  name: "www",
  content: "192.0.2.10",
});

console.log(subdomains.length, subdomain.fullDomain, record.id);
```

The client defaults to `https://umt.media`. Set the `baseUrl` constructor option to use another HTTPS deployment or a loopback HTTP preview. You can pass a custom `fetch` implementation for testing. Failed API responses reject with an instance of `UmtError` containing the HTTP status and, when available, the API response body.

The SDK supports subdomains, DNS records, root domains, API keys, webhooks, and account operations. Use a key with the required resource scope. Credential and account endpoints require an unrestricted key or a dashboard session, depending on the endpoint. The SDK takes a bearer key and does not use dashboard cookies.
