import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function sqlLiteral(value) {
  if (value == null) return "NULL";
  if (typeof value === "boolean") return String(Number(value));
  if (typeof value === "number") return String(value);
  return "'" + value.replaceAll("'", "''") + "'";
}

export function insert(table, values) {
  const quoted = Object.values(values).map(sqlLiteral);
  return `INSERT INTO ${table} (${Object.keys(values).join(", ")}) VALUES (${quoted.join(", ")})`;
}

export function checkUnique(rows, key, label) {
  if (new Set(rows.map(key)).size !== rows.length) throw new Error("Duplicate " + label + " in source export");
}

export async function runImportCli(moduleUrl, prepare) {
  const [, script, source, destination] = process.argv;
  if (!script || moduleUrl !== pathToFileURL(script).href) return;
  if (!source || !destination) throw new Error(`Usage: node ${script} source.json destination.sql`);
  const { counts, statements } = prepare(JSON.parse(await readFile(source, "utf8")));
  await writeFile(destination, statements.join(";\n") + (statements.length ? ";\n" : ""), { flag: "wx", mode: 0o600 });
  console.log("Prepared rows", counts);
}
