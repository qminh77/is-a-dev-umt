import { brand } from "@/lib/brand";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const cliCommands = [
  { cmd: `${brand.cliCommand} login <key>`, desc: "Authenticate with your API key" },
  { cmd: `${brand.cliCommand} list`, desc: "List all your subdomains" },
  { cmd: `${brand.cliCommand} claim <name> --target <host>`, desc: "Create a new subdomain" },
  { cmd: `${brand.cliCommand} info <subdomain>`, desc: "List DNS records for a subdomain" },
  { cmd: `${brand.cliCommand} dns add <subdomain> --type A --content 192.0.2.10`, desc: "Add a DNS record" },
  { cmd: `${brand.cliCommand} dns rm <id>`, desc: "Delete a DNS record by ID" },
  { cmd: `${brand.cliCommand} logs`, desc: "View recent activity logs" },
];

export default function DeveloperCli() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">CLI Reference</h1>
        <p className="text-sm text-muted-foreground">Command-line tool for {brand.name}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Installation</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="rounded-lg bg-muted p-4 text-sm font-mono">{"npm ci\nnpm run build:cli\nnode cli/dist/index.js --help"}</pre>
          <p className="mt-2 text-xs text-muted-foreground">Build from the repository with Node.js 22.12 or later. After publication, install {brand.cliPackage} with npm.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Authentication</CardTitle>
        </CardHeader>
        <CardContent>
          <pre className="rounded-lg bg-muted p-4 text-sm font-mono">{brand.cliCommand} login &quot;$UMT_API_KEY&quot;</pre>
          <p className="mt-2 text-xs text-muted-foreground">
            Create an API key in Dashboard → API Keys. The CLI saves it in your user configuration directory.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Commands</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {cliCommands.map((c) => (
              <div key={c.cmd} className="flex items-start gap-4">
                <code className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-mono">
                  {c.cmd}
                </code>
                <span className="text-xs text-muted-foreground">{c.desc}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
