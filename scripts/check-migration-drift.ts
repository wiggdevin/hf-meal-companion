// Read-only check comparing supabase/migrations versions against a database via Management API.
import { readdirSync } from "node:fs";
import path from "node:path";
import { diffMigrations, versionFromFilename } from "@/lib/migrations/drift";
import { errMsg } from "./_root-a-cli";

const resolveRef = () => process.env.SUPABASE_PROJECT_REF
  || /^https:\/\/([^.]+)\.supabase\.co/.exec(process.env.SUPABASE_URL ?? "")?.[1] || null;

async function main(): Promise<void> {
  const [token, ref] = [process.env.SUPABASE_ACCESS_TOKEN, resolveRef()];
  if (!token || !ref) return console.log("migration drift: skipped (SUPABASE_ACCESS_TOKEN / project ref not set)");
  const repo = readdirSync(path.join(process.cwd(), "supabase/migrations"))
    .map(versionFromFilename).filter((v): v is string => v !== null).sort();
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: "select version from supabase_migrations.schema_migrations order by version;" }),
  });
  if (!res.ok) throw new Error(`Management API returned ${res.status}`);
  const applied = ((await res.json()) as { version: string }[]).map((r) => r.version);
  const drift = diffMigrations(repo, applied);
  console.log(`repo: ${repo.length} migrations, database: ${applied.length} applied`);
  if (drift.clean) return console.log("migration drift: none");
  for (const v of drift.missing) console.error(`  MISSING in database: ${v}`);
  for (const v of drift.unknown) console.error(`  UNKNOWN to repo:     ${v}`);
  console.error("\nApply missing migrations before treating a deploy as complete — see docs/CONTRIBUTING.md.");
  process.exit(1);
}

main().catch((e: unknown) => { console.error(errMsg(e)); process.exit(1); });
