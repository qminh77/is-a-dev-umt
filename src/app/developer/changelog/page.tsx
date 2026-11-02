import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface Release {
  version: string;
  date: string;
  tag: "stable" | "beta" | "deprecated";
  changes: { type: "feature" | "fix" | "breaking" | "improvement"; text: string }[];
}

const releases: Release[] = [
  {
    version: "Cloudflare Workers migration",
    date: "In development",
    tag: "beta",
    changes: [
      { type: "improvement", text: "The Worker uses D1 for application data and private R2 for certificate PDFs." },
      { type: "fix", text: "The CLI and TypeScript SDK use the same tenant-scoped API as the dashboard." },
      { type: "improvement", text: "Webhook delivery retries are persisted in D1." },
      { type: "breaking", text: "Webhook destinations must use approved HTTPS hostnames." },
    ],
  },
];

const tagStyles: Record<string, string> = {
  stable: "text-green-600 border-green-600",
  beta: "text-amber-600 border-amber-600",
  deprecated: "text-red-600 border-red-600",
};

const changeStyles: Record<string, string> = {
  feature: "text-blue-600",
  fix: "text-green-600",
  breaking: "text-red-600",
  improvement: "text-neutral-600 dark:text-neutral-400",
};

export default function ChangelogPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Changelog</h1>
        <p className="text-muted-foreground">Changes to the API, CLI and SDK.</p>
      </div>

      <div className="space-y-4">
        {releases.map((release) => (
          <Card key={release.version}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base font-mono">{release.version}</CardTitle>
                  <Badge variant="outline" className={tagStyles[release.tag]}>{release.tag}</Badge>
                </div>
                <CardDescription>{release.date}</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1.5">
                {release.changes.map((change, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <span className={`mt-0.5 shrink-0 font-medium ${changeStyles[change.type]}`}>
                      {change.type === "feature" && "+"}
                      {change.type === "fix" && "✓"}
                      {change.type === "breaking" && "⚠"}
                      {change.type === "improvement" && "→"}
                    </span>
                    <span className={change.type === "breaking" ? "text-red-700 dark:text-red-400" : "text-muted-foreground"}>
                      {change.text}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>


    </div>
  );
}
