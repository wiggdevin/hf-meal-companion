/** Read-only recipe coverage harness: account vs no-rules candidate counts without writes. */
import { writeFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClientForCli } from "@/lib/server/admin";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import { searchCatalog } from "@/lib/recipe-catalog/repository";
import type { RecipeSearch } from "@/lib/recipe-catalog/types";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { loadRecipeCandidates } from "@/lib/server/recipe-candidates";
import { loadEnvLocal } from "./load-env-local";

export const COVERAGE_QUERIES = ["chicken dinner", "easy breakfast", "salmon", "snack", "beef", "quick lunch"] as const;
export const COVERAGE_COACH_WISH = "Find me an easy chicken dinner recipe";
const WRITES = new Set(["insert", "upsert", "update", "delete"]);
const REASONS: readonly [RegExp, string][] = [
  [/Avoid list or food rules/, "rules_conflict"],
  [/preference or restriction evidence/, "evidence_missing"],
  [/requested dish, cuisine, time, and effort/, "no_dish_match"],
  [/not available for these filters/, "filters_exhausted"],
];
export type Row = { scenario: string; profile: "account" | "no-rules"; count: number; names?: string[]; reasons: string[] };

export function readOnlyClient(client: SupabaseClient): SupabaseClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "rpc") return () => { throw new Error("read-only harness: rpc refused"); };
      if (prop === "storage" || prop === "functions" || prop === "auth") throw new Error(`read-only harness: ${prop} refused`);
      if (prop === "schema") return (name: string) => readOnlyClient(target.schema(name) as unknown as SupabaseClient);
      if (prop !== "from") return Reflect.get(target, prop, receiver);
      return (table: string) => new Proxy(target.from(table), {
        get(b, key, rcv) {
          if (typeof key === "string" && WRITES.has(key)) {
            return () => { throw new Error(`read-only harness: ${key} on ${table} refused`); };
          }
          const value = Reflect.get(b, key, rcv);
          return typeof value === "function" ? value.bind(b) : value;
        },
      });
    },
  });
}

export const reasonCodes = (msgs: readonly string[]): string[] => msgs.map((m) => REASONS.find(([re]) => re.test(m))?.[1] ?? "other");
export const reportRows = (rows: readonly Row[]): Row[] =>
  rows.map((r) => r.profile === "account" ? { scenario: r.scenario, profile: r.profile, count: r.count, reasons: r.reasons } : r);
export function formatRow(row: Row): string {
  const detail = row.profile === "no-rules" && row.count ? `  [${(row.names ?? []).join("; ")}]`
    : row.reasons.length ? `  (${row.reasons.join(", ")})` : "";
  return `${row.profile.padEnd(8)} ${String(row.count).padStart(3)}  ${row.scenario}${detail}`;
}

export async function runCoverage(client: SupabaseClient, userId: string): Promise<Row[]> {
  const scenarios: { label: string; search: RecipeSearch }[] = [
    ...COVERAGE_QUERIES.map((q) => ({ label: `query:${q}`, search: { query: q, limit: 64 } })),
    { label: `coach:${COVERAGE_COACH_WISH}`, search: recipeSearchFromWish(COVERAGE_COACH_WISH, 3).search },
  ];
  const rows: Row[] = [];
  for (const { label, search } of scenarios) {
    const acc = await loadRecipeCandidates(client, userId, search);
    rows.push({ scenario: label, profile: "account", count: acc.candidates.length, reasons: reasonCodes(acc.noResultReasons) });
    const found = findRecipeCandidates(await searchCatalog(client, search), search,
      { profile: { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] } });
    rows.push({ scenario: label, profile: "no-rules", count: found.candidates.length,
      names: found.candidates.map((c) => c.name), reasons: reasonCodes(found.noResultReasons) });
  }
  return rows;
}

if (process.argv[1]?.endsWith("recipe-coverage.ts")) {
  loadEnvLocal();
  const args = process.argv.slice(2);
  const flag = (p: string) => args.find((a) => a.startsWith(p))?.slice(p.length);
  const userId = flag("--user-id="), out = flag("--out=");
  if (!userId) { process.stderr.write("Usage: [--production] --user-id=<uuid> [--out=file]\n"); process.exit(1); }
  runCoverage(readOnlyClient(adminClientForCli({ production: args.includes("--production") })), userId).then((rows) => {
    for (const row of rows) process.stdout.write(`${formatRow(row)}\n`);
    if (out) writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), rows: reportRows(rows) }, null, 2)}\n`);
  }).catch((e: unknown) => {
    process.stderr.write(`coverage failed: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
}
