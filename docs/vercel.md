# Vercel deployment with Cloudflare data services

Vercel runs Next.js, including authentication, dashboard rendering, and the public API. A dedicated Cloudflare Worker connects Vercel to one D1 database and one private R2 bucket. It also handles scheduled cleanup and webhook retries. DNS mutations use the Cloudflare DNS API with a token restricted to the project's zone.

## Cloudflare

1. Create the D1 database and private R2 bucket using the names in [the Cloudflare guide](cloudflare.md). Use separate resources for staging.
2. Set `APP_URL` to the exact HTTPS site origin and `CLOUDFLARE_D1_DATABASE_ID` to the assigned database ID. Generate config with `npm run cf:config -- production --data-worker`.
3. Apply the D1 migrations with `npx wrangler d1 migrations apply DB --remote --config wrangler.production-data.local.json`. Add the verified registration zone to `root_domains` and keep public registration closed while configuring authentication and mail.
4. Generate a 32-byte hex credential. Deploy `is-a-dev-umt-data` using `npx wrangler deploy --config wrangler.production-data.local.json --secrets-file /protected/path/to/secrets.json`, with the credential stored under `CLOUDFLARE_DATA_SECRET`. Treat this as a privileged server credential granting this application access to its own database and certificate files.

## Vercel

Use the Next.js preset and the `npm run build` build command. The package declares its supported Node.js range. Vercel Functions run in Singapore (`sin1`), near the project's D1 deployment. Add the following environment variables to the deployment environment.

| Variables | Purpose |
| --- | --- |
| `APP_URL`, `NEXTAUTH_URL` | Exact canonical HTTPS origin |
| `CLOUDFLARE_DATA_URL` | Cloudflare data Worker HTTPS origin |
| `CLOUDFLARE_DATA_SECRET` | Secret shared with the data Worker |
| `NEXTAUTH_SECRET`, `CERTIFICATE_SIGNING_KEY` | Separate application secrets |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Turnstile widget key and secret, with the site hostname enabled |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN` | Managed DNS zone and restricted DNS Write credential |
| `EMAIL_FROM`, `RESEND_API_KEY` | Verified sender and credential for verification and password reset emails |

Configure optional OAuth, SMS, and assistant provider credentials if those features are offered. Verify sign-in, registration, and password-reset delivery before opening public registration. Check that the data Worker rejects unauthenticated requests. Verify `/api/domains` and `/api/status-page` on the default Vercel URL before moving a custom domain. Update the exact app origin in both platforms and review the corresponding Turnstile and OAuth hostnames when moving the domain.

## Local checks

Run `npm run lint`, `npm run typecheck`, and `npm test`. The integration test starts an isolated data Worker and verifies D1 prepared statements, batch rollback, authentication, and round-trip storage of certificate bytes. The existing OpenNext build and local Worker preview still exercise native bindings.
