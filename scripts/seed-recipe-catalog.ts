/** Reviewed pilot seed: offline by default, --preflight/--dry-run reads, --write seeds. */
import { pathToFileURL } from "node:url";
import { adminClientForSeedTarget } from "@/lib/server/admin";
import { pilotManifest, preflightPilotCatalog, seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";

export type SeedTarget = { url: string; mode: "local" | "production" };
type SeedEnv = Record<string, string | undefined>;
const ALLOWED = new Set(["--production", "--write", "--preflight", "--dry-run"]);

export function resolveSeedTarget(args: string[], env: SeedEnv): SeedTarget {
  const production = args.includes("--production");
  if (args.some((a) => !ALLOWED.has(a) && !a.startsWith("--confirm-project-ref="))) throw new Error("Unknown seed option");
  const url = production ? env.SUPABASE_URL : env.SUPABASE_TEST_URL;
  if (!url) throw new Error(production ? "Production Supabase URL is missing" : "Local test Supabase URL is missing");
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Configured Supabase URL is invalid"); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new Error("Configured Supabase URL must be a bare origin");
  }
  const confirms = args.filter((a) => a.startsWith("--confirm-project-ref="));
  if (!production) {
    if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) throw new Error("Local seed target must use a loopback SUPABASE_TEST_URL");
    if (confirms.length) throw new Error("Project-ref confirmation is only for --production");
    return { url: parsed.origin, mode: "local" };
  }
  const ref = env.SUPABASE_PROJECT_REF;
  if (parsed.protocol !== "https:" || parsed.port || !ref || !/^[a-z0-9]{15,30}$/.test(ref)
    || confirms.length !== 1 || confirms[0].slice(22) !== ref || parsed.hostname !== `${ref}.supabase.co`) {
    throw new Error("Production target requires one exact --confirm-project-ref matching SUPABASE_PROJECT_REF and SUPABASE_URL origin");
  }
  return { url: parsed.origin, mode: "production" };
}

export async function runSeed(args: string[], env: SeedEnv): Promise<string> {
  const m = pilotManifest();
  const summary = `Original pilot manifest: ${m.recipes} recipes, ${m.ingredientLines} ingredient lines, `
    + `${m.foodDbIds} FoodDB IDs, ${m.steps} steps; original rights, source revision and estimated nutrition checked.`;
  const readOnly = args.includes("--preflight") || args.includes("--dry-run"), write = args.includes("--write");
  if (!write && !readOnly) {
    if (args.length) throw new Error("Pass --preflight/--dry-run to read the catalog or --write to seed it");
    return `${summary}\nNo database request made. Pass --preflight for a read-only check.`;
  }
  if (write && readOnly) throw new Error("Choose either --write or --preflight/--dry-run");
  const target = resolveSeedTarget(args, env);
  const client = adminClientForSeedTarget(target, env);
  const pre = await preflightPilotCatalog(client);
  if (!write) return `${summary}\nRead-only ${target.mode} preflight: ${pre.toCreate} to create, ${pre.skipped} existing; no writes.`;
  const res = await seedPilotCatalog(client);
  return `${summary}\n${target.mode} seed: created ${res.created}, skipped ${res.skipped}.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSeed(process.argv.slice(2), process.env).then((m) => process.stdout.write(`${m}\n`)).catch((e) => {
    process.stderr.write(`Recipe pilot seed failed: ${e instanceof Error ? e.message : "unknown error"}\n`);
    process.exitCode = 1;
  });
}
