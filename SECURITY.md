# Security policy

To report a vulnerability, use [GitHub private vulnerability reporting](https://github.com/qminh77/is-a-dev-umt/security/advisories/new) if the repository has enabled it. If private reporting is unavailable, open an issue asking for a private channel and omit the technical details. Do not attach credentials, private customer data, or a database export.

Include the affected revision or route, the conditions necessary to observe the issue, and its impact. Evidence from a local or authorized staging instance is sufficient. For the supported environment and deployment controls, see [the Cloudflare guide](docs/cloudflare.md).

Runtime credentials belong in Wrangler Secrets. Generated legacy import SQL can contain private account data and must be stored outside the repository. Local tests use isolated D1 and R2 bindings.
