import { readFile, writeFile } from "node:fs/promises";
import { brand } from "../packages/sdk/src/brand.ts";

const target = process.argv[2];
const dataWorker = process.argv.includes("--data-worker");
if (!["staging", "production"].includes(target)) {
  throw new Error("Specify staging or production");
}

const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID;
if (!databaseId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(databaseId)) {
  throw new Error("Set CLOUDFLARE_D1_DATABASE_ID for the selected environment");
}

const appUrl = URL.parse(process.env.APP_URL ?? (target === "production" ? brand.url : ""));
if (!appUrl || appUrl.protocol !== "https:" || appUrl.href !== `${appUrl.origin}/`) {
  throw new Error("APP_URL must be an HTTPS origin");
}

const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const suffix = target === "staging" ? "-staging" : "";
config.name += suffix;
if (dataWorker) {
  config.name += "-data";
  config.main = "workers/data-entry.ts";
  config.workers_dev = true;
  config.preview_urls = false;
  delete config.assets;
}
for (const database of config.d1_databases) {
  database.database_name += suffix;
  database.database_id = databaseId;
}
for (const bucket of config.r2_buckets) bucket.bucket_name += suffix;

config.vars = { APP_URL: appUrl.origin, NEXTAUTH_URL: appUrl.origin };
const filename = `wrangler.${target}${dataWorker ? "-data" : ""}.local.json`;
await writeFile(new URL(`../${filename}`, import.meta.url), JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
console.log(`Prepared ${filename}`);
