# is-a-dev-umt

**Free domains. Built for developers.**

[umt.media](https://umt.media) is a non-commercial community project. Developers can register a subdomain, manage its Cloudflare DNS records, and connect it to their hosting provider. The web dashboard, API, and `umt` CLI use the same DNS operations.

## Origin and acknowledgments

is-a-dev-umt started from the SubDNS codebase and is developed and maintained independently for the umt.media community. Thank you to `prince-m2hgamerz` and the SubDNS contributors for creating and sharing the original project. [Original SubDNS repository](https://github.com/prince-m2hgamerz/subdns)

## Run locally

Use Node.js 22.12 or later and npm. Wrangler emulates D1 and R2 locally.

```bash
npm ci
npm run db:migrate:local
cp .dev.vars.example .dev.vars
npm run build:worker
npm run preview
```

Open `http://127.0.0.1:8787`. For the interactive verification flows, set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` at build time and `TURNSTILE_SECRET_KEY` in `.dev.vars`. Use `.env.local` with `npm run dev` for Next.js development.

```bash
npm run typecheck
npm run lint
npm test
npm run test:worker-auth
npm run test:worker-migration
```

## CLI and API

The CLI package is `@is-a-dev-umt/cli`. Run it from the checkout with `npm run build:cli` and `node cli/dist/index.js --help`. Create an API key in the dashboard before calling authenticated commands.

```bash
umt login YOUR_API_KEY
umt claim my-project --target my-project.vercel.app --domain umt.media
umt list
```

Once DNS is confirmed, add `my-project.umt.media` as a custom domain in the project's hosting provider. See the [hosting guide](docs/tutorials/platform-guide.md) and [DNS guide](docs/tutorials/dns-management.md).

## Architecture and deployment

Next.js runs through OpenNext on Cloudflare Workers. The Worker binds D1 as `DB` and a private R2 bucket as `STORAGE`. Cloudflare DNS is the DNS provider. Routes live in `src/app`, the CLI in `cli`, and the TypeScript SDK in `packages/sdk`.

D1 stores application data, including identity, DNS operation state, billing history, webhook queues, and assistant conversations. Ownership certificate metadata lives in D1 and the PDF files are stored in private R2. The [Cloudflare guide](docs/cloudflare.md) covers environment configuration, offline import, validation, and rollback. The Worker tests run against a local preview, including the CLI and SDK.

See [Security verification](docs/security-verification.md) for the checked controls and local test coverage.

For a Vercel deployment with Cloudflare D1 and private R2, follow the [Vercel deployment guide](docs/vercel.md).

## License

The project is distributed under the MIT License and retains the original copyright and license notice. [MIT License](LICENSE)
