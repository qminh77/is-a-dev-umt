# @is-a-dev-umt/cli

Manage subdomains on [umt.media](https://umt.media) with the `umt` command.

## Run from this repository

```bash
npm ci
npm run build:cli
node cli/dist/index.js --help
```

After the package is published, install it with `npm install -g @is-a-dev-umt/cli`.

## Use the CLI

Create an API key under **Dashboard → API Keys**. The CLI stores the key in your user configuration directory.

```bash
umt login YOUR_API_KEY
umt claim my-project --target my-project.vercel.app --domain umt.media
umt list
umt info my-project.umt.media
umt dns add my-project --type A --content 192.0.2.10
umt logs
umt logout
```

Set `UMT_API_URL` or run `umt config set baseUrl http://localhost:3000` to use another instance. HTTPS is required for remote instances.
In CI, supply `UMT_API_KEY` through the runner's secret environment and run commands without saving credentials through `umt login`.
