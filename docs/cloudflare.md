# Cloudflare development and deployment

## Bindings and environments

| Resource | Production name | Binding |
|---|---|---|
| Worker | `is-a-dev-umt` | |
| D1 database | `is-a-dev-umt-db` | `DB` |
| Private R2 bucket | `is-a-dev-umt-storage` | `STORAGE` |

The default Wrangler config uses local bindings. Staging uses resources with a `-staging` suffix. To produce an environment-specific config, set `CLOUDFLARE_D1_DATABASE_ID` to the database ID assigned to the target and run `npm run cf:config -- staging` or `npm run cf:config -- production`. For staging, also set `APP_URL` to its HTTPS origin.

Keep secrets in Wrangler Secrets for each Worker. The authentication secret, certificate signing key, and Cloudflare DNS token serve separate purposes. Give the DNS token read and edit access only for registered zones. Configure the Turnstile site key at build time and the site secret in the Worker. Transactional email uses the existing Resend provider over HTTPS. Set `EMAIL_FROM` to a sender verified in your account.

A root-domain row links a registration suffix to a Cloudflare zone. Registrar, nameserver, DNSSEC, and glue records are managed outside this repository.

## Local checks

```bash
npm run db:migrate:local
npm test
npm run build:worker
npm run test:worker-auth
npm run test:worker-migration
npm run preview
```

The integration tests create isolated local D1 and R2 resources. The Worker authentication test starts an isolated preview with test accounts and checks sign-in, email verification, password reset, token revocation, and tenant and admin boundaries over HTTP. The default registration domain is `umt.media` when the domain has been added and enabled.

## Staging and deployment

Use separate D1 and private R2 resources for staging. Bind an API token scoped to DNS on the intended test zone and load runtime credentials through Wrangler Secrets, including `NEXTAUTH_SECRET`, `TURNSTILE_SECRET_KEY`, and `CERTIFICATE_SIGNING_KEY`. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` at build time and allow the staging hostname on the corresponding Turnstile widget. The mail, SMS, OAuth, and assistant providers need configuration only when their features are used.

Generate the staging config with the assigned database ID and HTTPS origin in the environment, then package the Worker locally.

```bash
npm run cf:config -- staging
npm run build:worker
npx wrangler deploy --dry-run --config wrangler.staging.local.json
```

After authorizing staging resources, apply [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) with `npx wrangler d1 migrations apply DB --remote --config wrangler.staging.local.json`. Apply a reviewed offline export in dependency order, then use `npx wrangler deploy --config wrangler.staging.local.json` for the Worker. Use the production config and its separate credential set only after signing off on staging and backups.

The dry run verifies packaging and bindings. Check invocation CPU time on staging before enabling password sign-in, signup, password resets, PDF generation, or scheduled retries for production traffic. Password hashing intentionally retains its existing bcrypt work factor. Cloudflare lists a 10 ms CPU limit per HTTP request and cron invocation on Workers Free. [Workers platform limits](https://developers.cloudflare.com/workers/platform/limits/)

## Migration and rollback

Before a real cutover, capture a read-only export and preserve a recoverable source snapshot. Verify IDs, root-domain-to-zone mappings, foreign keys, ownership, row counts, and timestamps against the source. Run integration and rollback checks against staging copies. Keep the legacy application version and its snapshot available until D1 and DNS reconciliation have been verified. A rollback after real DNS writes requires comparing provider records as well as restoring a database snapshot.

For the settings and root-domain tables, prepare an offline JSON export with `app_settings` and `root_domains` arrays using their legacy column names. Run `node scripts/prepare-platform-import.mjs source.json platform-import.sql` and review the row counts. The generated statements preserve root-domain IDs and zone mappings and apply the new branding defaults. Validate the SQL against a fresh local D1 copy before considering a staging import.

Use `node scripts/prepare-account-import.mjs accounts.json account-import.sql` on a protected export containing `users` and `api_keys` arrays. Include `oauth_accounts` and `password_reset_tokens` if the source has those records. The import retains user IDs and password hashes, links OAuth subjects to their existing accounts, and hashes API keys and reset tokens. Legacy passwords remain usable on migrated accounts. Verification is required for newly registered password accounts.

Use `node scripts/prepare-dns-import.mjs network.json network-import.sql` on an export containing `subdomains` and `dns_records` arrays. Include the `reserved_names` and `activities` arrays if present. Apply the platform and account import first on a local copy so D1 can verify foreign keys. The DNS import preserves source provider record IDs and checks that exported delegated nameservers have a corresponding source record. Check the imported records against Cloudflare in an authorized staging validation before cutting over DNS writes.

Subdomain registration reserves the name in D1 before making a Cloudflare DNS batch request. All expected records must be confirmed before the registration becomes active. If the provider times out, retry the same request after the mutation lease expires. The application uses record comments to reconcile the original request in the configured zone. Managed record creation, editing, deletion, and DDNS use the same per-subdomain lease. Local integration tests simulate timeouts after provider writes and check ownership, quota enforcement, and recovery.

Subdomain mode changes, individual deletions, and bulk deletions persist their intent in D1 before issuing DNS writes. Cloudflare mutations run in batches of up to 200. The app records the result after the provider confirms the batch. Retry an interrupted change with the same payload after the lease expires. Bulk deletion reports completed work and remaining IDs on partial failure. Retry receipts are retained for 24 hours. Cloudflare DNS propagation can continue after the provider confirms an operation.

Export review data as `kyc_verifications` and `abuse_flags` arrays and run `node scripts/prepare-registration-review-import.mjs reviews.json reviews-import.sql` after the user import. The source and generated SQL contain private identity details. Handle them as restricted migration data. Legacy document references are retained for inventory. Check the source storage for any referenced files before cutover and migrate confirmed files into private R2.

Use `node scripts/prepare-uptime-import.mjs uptime.json uptime-import.sql` on an export with `uptime_monitors` and `uptime_checks` arrays. Apply the DNS import first so D1 can match each monitor to its original tenant. Historical URLs and check records are preserved. New checks use HTTP or HTTPS on the registered subdomain or a verified custom domain linked to it. Checks do not follow redirects. An existing monitor targeting another host requires a verified link or an updated URL.

Use `node scripts/prepare-support-import.mjs support.json support-import.sql` after importing users. The script accepts `contact_messages`, `reports`, `user_agreements`, and `user_notification_preferences` arrays. Historical acceptance records are preserved, including any repeated acceptances.

Use `node scripts/prepare-custom-domain-import.mjs custom.json custom-import.sql` on exports with `custom_domains` and `certificates` arrays after importing users and DNS. Existing TXT verification tokens and certificate signatures are preserved. Set `LEGACY_CERTIFICATE_SIGNING_KEY` and `LEGACY_CERTIFICATE_ISSUER` to the original signing values for historical verification. The public result excludes the certificate owner's email.

Use `node scripts/prepare-billing-import.mjs billing.json billing-import.sql` on protected exports with `plan_configs` and `subscriptions` arrays. Import users first. Amounts are converted to integer paise. Annotate each order with `payment_mode` from its verified Cashfree environment, or set a top-level mode for a homogeneous export. Unclassified historical orders remain available as invoice records and require reconciliation before granting subscription access. Confirm the amounts, provider IDs and dates against Cashfree before cutover.

The free community deployment leaves `CASHFREE_CHECKOUT_ENABLED` off. The existing Cashfree checkout can be enabled through explicit environment configuration. Use the sandbox and `CASHFREE_ALLOW_SANDBOX_ENTITLEMENTS=true` only in an isolated staging environment. Existing signed callbacks use the appropriate provider key for the recorded order mode. Invoice downloads are generated on request, using the recorded amount. No PDF files are persisted by billing.

Use `node scripts/prepare-webhook-import.mjs webhooks.json webhooks-import.sql` on exports with `webhooks` and `webhook_deliveries` arrays. Endpoints, signing secrets and history are retained. Treat the export and generated SQL as secret material. A delivery targets the account's registered or verified hostname, or an exact integration hostname listed in `WEBHOOK_ALLOWED_HOSTS`. Redirect responses are recorded without following them. Retries are stored in D1 and continue on the next minute trigger. Receivers can deduplicate using the delivery ID header, which stays the same across retries. Do not configure allowlist entries for untrusted shared hosting.

Use `node scripts/prepare-assistant-import.mjs assistant.json assistant-import.sql` on exports with `conversations`, `messages` and `knowledge_chunks` arrays. Conversations and messages keep their IDs and user ownership. D1 FTS5 replaces the derived embedding index. Keep the original database export, including vectors and any previously indexed private subdomain data, for rollback. The admin reindex endpoint rebuilds the public-document index atomically from the bundled knowledge file.

Account deletion removes provider DNS records through the scoped DNS service and certificate objects through private R2 before deleting the D1 user. Earlier confirmed cleanup survives a temporary failure and the same account can retry. Plan or order history and other private child records are then removed with the user.

Verify these paths with an authorized staging copy before deployment.
