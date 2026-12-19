/** Re-derive one account's active target revision via lib/server/target-recompute.ts. */
import { fileURLToPath } from "node:url";
import type { TargetProfile } from "@/lib/api-types";
import type { TargetRevision } from "@/lib/types";
import { adminClient } from "@/lib/server/admin";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { assertWriteTarget } from "./food-membership-audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export type Args = { userId: string; date?: string; fix: boolean; production: boolean };

export function parseArgs(argv: readonly string[]): Args {
  let userId: string | undefined, date: string | undefined;
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--user-id" || arg === "--date") {
      const val = argv[++i];
      if (val === undefined || val.startsWith("--")) throw new Error(`${arg} needs a value`);
      if (arg === "--user-id") userId = val; else date = val;
    } else if (arg === "--fix" || arg === "--production") flags.add(arg);
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!userId || !UUID.test(userId)) throw new Error("--user-id <uuid> is required");
  if (date !== undefined) {
    const d = new Date(`${date}T12:00:00Z`);
    if (!DATE.test(date) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
      throw new Error("--date must be a real YYYY-MM-DD date");
    }
  }
  return { userId, date, fix: flags.has("--fix"), production: flags.has("--production") };
}

const activeLine = (a: TargetProfile | null) => !a ? "active: none"
  : `active: rev ${a.rev} from ${a.effective_from}, training ${a.kcal_train} kcal, rest ${a.kcal_rest} kcal, `
    + `kcal_min ${a.kcal_min} (${a.kcal_min_source ?? "?"}), weight ${a.input_weight_kg ?? "?"} kg `
    + `(${a.input_weight_source ?? "?"}), formula ${a.formula_name ?? "none"}`;

const revisionLine = (label: string, r: TargetRevision) => {
  const f = (r as TargetRevision & { floors?: { kcalMin: number; kcalMinSource: string } }).floors;
  const m = (x: TargetRevision["training"]) => `${x.kcal} kcal (P${x.protein} C${x.carbs} F${x.fat})`;
  return `${label}: from ${r.effectiveFrom}, training ${m(r.training)}, rest ${m(r.rest)}`
    + (f ? `, kcal_min ${f.kcalMin} (${f.kcalMinSource})` : "")
    + `, weight ${r.inputs.weightKg} kg (${r.inputs.weightSource})`;
};

export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  assertWriteTarget(argv.filter((a) => a === "--fix" || a === "--production"),
    process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL);
  const admin = adminClient();
  const out = await recomputeDerivedTarget(admin, args.userId, { today: args.date, dryRun: !args.fix });
  console.log(`user ${args.userId}\n${out.status === "written" ? "now " : ""}${activeLine(out.active)}`);
  if (out.status === "skipped") return console.log(`skipped: ${out.reason}`);
  if (out.status === "unsettled") throw new Error(`the profile or active revision kept changing for ${out.rounds} rounds; rerun`);
  if (out.status === "unchanged") {
    return console.log(`${revisionLine("expected", out.expected)}\nunchanged: the active revision already matches the stored profile`);
  }
  if (out.status === "would_write") {
    return console.log(`${revisionLine("would write", out.expected)}\nread-only: pass --fix (and --production on production) to write it`);
  }
  console.log(revisionLine(`written (rev ${out.revision.revision})`, out.revision));
  const check = await recomputeDerivedTarget(admin, args.userId, { today: args.date, dryRun: true });
  if (check.status !== "unchanged") throw new Error(`after write the target is ${check.status}`);
  console.log("verified: the active revision now matches the stored profile");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; });
}
