// Load .env.local for bare tsx scripts without overriding shell env; missing file is ignored.
import { loadEnvFile } from "node:process";

export function loadEnvLocal(file = ".env.local"): void {
  try { loadEnvFile(file); }
  catch (err: unknown) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
}
