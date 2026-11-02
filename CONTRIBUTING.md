# Contributing to is-a-dev-umt

Use [GitHub Issues](https://github.com/qminh77/is-a-dev-umt/issues) for reproducible bugs and proposals. Include the affected page or command, steps to reproduce, expected behavior, and a log excerpt with private information removed. Follow [SECURITY.md](SECURITY.md) to report a security issue.

## Development

Use Node.js 22.12 or later and npm. Run the commands below from the repository root.

```bash
npm ci
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run build:worker
npm run preview
```

Wrangler uses local D1 and R2 by default. Use fixtures and local test services for changes involving authentication, DNS, or payments. See [the Cloudflare guide](docs/cloudflare.md) for staging configuration and migration procedures.

Before submitting a change, run the checks below.

```bash
npm run lint
npm run typecheck
npm test
npm run build:worker
npm run test:worker-auth
npm run test:worker-migration
```

Keep changes focused. Describe any changes to API contracts, data migrations, permission checks, or deployment settings in the pull request. Attach screenshots for visible UI changes.

## Source layout

- `src/app` holds Next.js pages and route handlers.
- `src/lib/db` holds D1 access and query logic. SQL migrations are under `migrations/d1`.
- `src/lib/dns` holds domain and DNS lifecycle operations. Routes share its ownership checks and recovery behavior.
- `workers/entry.ts` runs Worker request and scheduled handlers.
- `cli` and `packages/sdk` hold the Node CLI and TypeScript SDK.
