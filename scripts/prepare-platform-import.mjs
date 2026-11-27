import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const plainText = z.string().refine((value) => !value.includes("\0"));
const platformExport = z.object({
  app_settings: z.array(z.object({ key: plainText, value: plainText })),
  root_domains: z.array(z.object({
    id: plainText.min(1),
    domain: z.string().trim().toLowerCase().max(253)
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/),
    zone_id: z.string().regex(/^[0-9a-f]{32}$/i),
    is_active: z.boolean(),
    is_default: z.boolean(),
    sort_order: z.number().int(),
    created_at: z.iso.datetime({ offset: true }),
  })),
});

function sqlText(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}

export function preparePlatformImport(input) {
  const result = platformExport.safeParse(input);
  if (!result.success) {
    throw new Error("Invalid export fields: " + result.error.issues.map((issue) => issue.path.join(".")).join(", "));
  }

  const { app_settings, root_domains } = result.data;
  if (new Set(app_settings.map(({ key }) => key)).size !== app_settings.length) {
    throw new Error("Duplicate application setting keys in source");
  }
  if (new Set(root_domains.map(({ id }) => id)).size !== root_domains.length ||
      new Set(root_domains.map(({ domain }) => domain)).size !== root_domains.length ||
      root_domains.filter(({ is_default }) => is_default).length > 1) {
    throw new Error("Resolve duplicate root-domain IDs, names, or defaults in the source export");
  }

  const brandDefaults = new Set(["siteName", "siteDescription"]);
  const settings = app_settings.filter(({ key }) => !brandDefaults.has(key));
  const statements = [
    ...settings.map(({ key, value }) =>
      `INSERT INTO app_settings (key, value) VALUES (${sqlText(key)}, ${sqlText(value)})`),
    ...root_domains.map((row) => `INSERT INTO root_domains
      (id, domain, zone_id, is_active, is_default, sort_order, created_at)
      VALUES (${sqlText(row.id)}, ${sqlText(row.domain)}, ${sqlText(row.zone_id)},
      ${Number(row.is_active)}, ${Number(row.is_default)}, ${row.sort_order},
      ${sqlText(new Date(row.created_at).toISOString())})`),
  ];
  return {
    counts: { app_settings: settings.length, root_domains: root_domains.length },
    statements,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) throw new Error("Usage: node scripts/prepare-platform-import.mjs source.json destination.sql");
  const { counts, statements } = preparePlatformImport(JSON.parse(await readFile(source, "utf8")));
  await writeFile(destination, statements.join(";\n") + (statements.length ? ";\n" : ""), { flag: "wx", mode: 0o600 });
  console.log("Prepared rows", counts);
}
