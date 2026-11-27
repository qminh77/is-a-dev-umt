import "server-only";
import { eq } from "drizzle-orm";
import { brand } from "./brand";
import { getDatabase } from "./db";
import { appSettings } from "./db/settings";

const DEFAULT_SETTINGS: Record<string, string> = {
  siteName: brand.name,
  siteDescription: brand.slogan,
  registrationOpen: "true",
  defaultSubdomainLimit: "10",
  maxSubdomainLength: "63",
  payment_mode: "test",
};

export async function getSettings(): Promise<Record<string, string>> {
  const rows = await getDatabase().select().from(appSettings);
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map(({ key, value }) => [key, value])) };
}

export async function updateSetting(key: string, value: string): Promise<Record<string, string>> {
  await getDatabase()
    .insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value } });
  return getSettings();
}

export async function deleteSetting(key: string): Promise<Record<string, string>> {
  await getDatabase().delete(appSettings).where(eq(appSettings.key, key));
  return getSettings();
}
