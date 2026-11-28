import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getDataWorker, WorkerCertificateStorage, WorkerDatabase } from "./data-worker-client";

export function getDataBindings(): Pick<CloudflareEnv, "DB" | "STORAGE"> {
  const worker = getDataWorker();
  if (worker) return { DB: new WorkerDatabase(worker), STORAGE: new WorkerCertificateStorage(worker) };
  return getCloudflareContext().env;
}
