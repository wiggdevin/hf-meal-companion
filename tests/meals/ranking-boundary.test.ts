// Phase 18 W7 acceptance 4 (pref-2 never reaches lib/policy or emits verdict fields) and H5 (no race/ethnicity axis).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRIOR_COHORTS } from "@/lib/foods/universe/prior";
import { OCCASIONS } from "@/lib/meals/occasion";
import { preferenceScores, tasteValues } from "@/lib/meals/preference";
import { parseMealSnapshot, RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION } from "@/lib/meals/snapshot";
const SENSITIVE = /\brace\b|\bracial\b|ethnic|hispanic|RIDRETH/i;
const VERDICT = /verdict|allowed|blocked|unverified|excluded|admit|avoid|policy|status/i;
const snapshot = { schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: RANKING_VERSION, accountId: "acct-1",
  computedAt: "2026-10-06T00:00:00.000Z", inputsHash: "h", foods: { f1: { userRefId: "u1", catalogRefId: null,
    parts: ["anchor"], family: null, occasion: Object.fromEntries(OCCASIONS.map((o) => [o, { score: 0.5, source: "neutral" }])) } } };
function importClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.join(path.dirname(from), spec) : null;
    if (base === null) return null;
    for (const f of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
      if (existsSync(f) && /\.tsx?$/.test(f)) return path.normalize(f);
    }
    if (existsSync(`${base}.json`)) return path.normalize(`${base}.json`);
    throw new Error(`unresolved import ${spec} from ${from}`);
  };
  const walk = (f: string) => {
    if (seen.has(f) || !seen.add(f) || !/\.tsx?$/.test(f)) return;
    for (const m of readFileSync(f, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const next = resolve(f, m[1]); if (next) walk(next);
    }
  };
  walk(path.normalize(entry)); return seen;
}
const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
};
describe("H5 and W7 acceptance 4", () => {
  it("keeps race/ethnicity out of snapshots/cohorts/migrations and pref-2 isolated from lib/policy/verdicts", () => {
    const parsed = parseMealSnapshot({ ...snapshot, raceEthnicity: "x", foods: { f1: { ...snapshot.foods.f1, ethnicity: "x" } } });
    const col = /\b\w*(race|ethnic|hispanic)\w*\s+(text|varchar|smallint|integer|int|boolean|jsonb)/i;
    const closure = [...importClosure("lib/meals/preference.ts")];
    const scores = preferenceScores({ episodes: 3, foods: [{ key: "shrimp", prior: 1, rules: -5, cuisineTiers: ["core"],
      signals: { favored: true, disliked: true, eaten: 3, chosen: 2, shop: 1, pantry: 1, notThis: { lunch: 2 } },
      neighbours: [{ key: "crab", k: 0.9, sensory: true }] }, { key: "crab", signals: { disliked: true } }] });
    expect([parsed !== null, SENSITIVE.test(JSON.stringify(parsed)), SENSITIVE.test(readFileSync("lib/meals/snapshot.ts", "utf8")),
      PRIOR_COHORTS.filter((c) => SENSITIVE.test(c)), SENSITIVE.test(readFileSync("lib/foods/universe/prior.ts", "utf8")),
      readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")
        && col.test(readFileSync(path.join("supabase/migrations", f), "utf8"))),
      closure.includes(path.normalize("lib/meals/preference.ts")),
      closure.filter((f) => f.split(path.sep).join("/").startsWith("lib/policy/")),
      [...keysDeep(scores), ...keysDeep(tasteValues(scores))].filter((k) => VERDICT.test(k)),
      /"(?:verdict|allowed|blocked|unverified|avoid)"/i.test(JSON.stringify(scores))])
      .toEqual([true, false, false, [], false, [], true, [], [], false]);
  });
});
