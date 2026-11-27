# CLI Guide

is-a-dev-umt has a command-line tool for managing subdomains without the web dashboard.

---

## Installation

From a local checkout using Node.js 22.12 or later:

```bash
npm ci
npm run build:cli
node cli/dist/index.js --help
```

After the package is published, run `npm install -g @is-a-dev-umt/cli` to use the `umt` command directly. Before publication, replace `umt` in each example with `node cli/dist/index.js` from the repository.

## Authentication

Create an API key in **Dashboard → API Keys** and set `UMT_API_KEY` in your shell. The CLI reads it from the environment. To keep the key in your user configuration directory, run `umt login "$UMT_API_KEY"` and then unset the environment variable. Run `umt logout` to remove the saved key.

## Quick Start

```bash
# Claim a subdomain
umt claim pvchat --target myapp.vercel.app

# List your subdomains
umt list

# Check a subdomain details
umt info pvchat

# Release a subdomain (delete it)
umt release pvchat
```

---

## Commands

### `umt claim <name>`

Create a new subdomain.

| Option | Alias | Default | Description |
|--------|-------|---------|-------------|
| `--target` | `-t` | — | Target URL/IP (required) |
| `--type` | — | `CNAME` | Record type: `A`, `AAAA`, `CNAME` |
| `--domain` | — | `umt.media` | Root domain |
| `--no-proxied` | — | Proxy enabled | Use DNS-only mode |

**Examples:**
```bash
umt claim myapp --target myapp.vercel.app
umt claim api --target 203.0.113.10 --type A --no-proxied
```

### `umt list`

List all your subdomains with their status.

```bash
umt list
```

### `umt info <name>`

Show detailed information about a subdomain including all DNS records.

```bash
umt info myapp
```

### `umt release <name>`

Delete a subdomain and all its DNS records.

```bash
umt release old-project
```

### `umt dns add <name>`

Add a DNS record to an existing subdomain.

| Option | Alias | Description |
|--------|-------|-------------|
| `--type` | — | Record type: `A`, `AAAA`, `CNAME`, `TXT`, `MX`, `SRV`, `CAA` |
| `--content` | — | Record content or value |
| `--name` | — | Label inside the subdomain. Defaults to its root. |
| `--ttl` | — | TTL in seconds (default: auto) |
| `--proxied` | `-p` | Enable Cloudflare proxy |
| `--priority` | — | Priority (for MX/SRV records) |

**Examples:**
```bash
umt dns add myapp --type A --content 76.76.21.21
umt dns add myapp --type TXT --content "v=spf1 include:_spf.google.com ~all"
umt dns add myapp --type MX --content aspmx.l.google.com --priority 10
```

### `umt dns rm <id>`

Remove a DNS record by its ID (get ID from `umt info <name>`).

```bash
umt dns rm dns_abc123
```

### `umt logs`

View your recent activity.

| Option | Default | Description |
|--------|---------|-------------|
| `--limit` | `20` | Number of log entries |

```bash
umt logs --limit 50
```

### `umt logout`

Remove stored API key.

```bash
umt logout
```

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `UMT_API_URL` | `https://umt.media` | Override API base URL |

---

## Exit Codes

| Code | Meaning |
|------|---------|
| `0` | Success |
| `1` | General error |

---

## Examples

### Deploy a project end-to-end

```bash
# 1. Claim the subdomain
umt claim my-portfolio --target portfolio-username.vercel.app

# 2. Add www redirect
umt dns add my-portfolio --name www --type CNAME --content portfolio-username.vercel.app

# 3. Verify
umt info my-portfolio

# 4. Done! Add my-portfolio.umt.media to Vercel settings
```

### Host a mail server

```bash
# Claim subdomain
umt claim mail --target 203.0.113.50 --type A --no-proxied

# Add MX records
umt dns add mail --type MX --content mail.example.com --priority 10

# Add SPF record
umt dns add mail --type TXT --content "v=spf1 mx ~all"

# Add DKIM record
umt dns add mail --type TXT --content "v=DKIM1; k=rsa; p=MIGfMA0GCSq..."
```

### API endpoint

```bash
umt claim api --target fly-app.fly.dev
```
