import "./local-only";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_ADMISSION_INPUTS, CLOCK_FUNCTIONS, SHARED_ADMISSION_INPUTS } from "@/lib/foods/world/admission-inputs";
import { HAS_DB, runSql } from "../helpers/supabase";

const DIR = path.join(process.cwd(), "supabase/migrations");
const TRIGGER = new RegExp(
  String.raw`create\s+trigger\s+\w+\s+(?:before|after)\s+([\s\S]+?)\s+on\s+public\.(\w+)[\s\S]*?execute\s+function\s+public\.(\w+)\(\)`,
  "gi", );
const EVENTS = ["insert", "update", "delete"] as const;
const expected = [...ACCOUNT_ADMISSION_INPUTS.map((t) => [t, CLOCK_FUNCTIONS.account] as const),
  ...SHARED_ADMISSION_INPUTS.map((t) => [t, CLOCK_FUNCTIONS.shared] as const), ];
function declaredTriggers(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const file of readdirSync(DIR).filter((n) => n.endsWith(".sql")).sort()) {
    for (const [, events, table, fn] of readFileSync(path.join(DIR, file), "utf8").matchAll(TRIGGER)) {
      const key = `${table}:${fn}`;
      const set = out.get(key) ?? new Set<string>();
      for (const e of EVENTS) if (new RegExp(`\\b${e}\\b`, "i").test(events)) set.add(e);
      out.set(key, set);
    }
  }
  return out;
}
describe("admission-input clock triggers", () => {
  it("names each table once and gives every table insert, update and delete clock triggers", () => {
    const all = [...ACCOUNT_ADMISSION_INPUTS, ...SHARED_ADMISSION_INPUTS];
    expect(new Set(all).size).toBe(all.length);
    const declared = declaredTriggers();
    expect(expected.flatMap(([t, fn]) => EVENTS.filter((e) => !declared.get(`${t}:${fn}`)?.has(e))
      .map((e) => `${t} ${e} ${fn}`))).toEqual([]);
  });
  it.skipIf(!HAS_DB)("the migrated database has them, enabled", () => {
    const rows = runSql(`select relname || ':' || proname || ':' || bits from (select c.relname, p.proname, bit_or(t.tgtype::int & 28)
      as bits from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid join pg_namespace n on
      n.oid = c.relnamespace and n.nspname = 'public' where not t.tgisinternal and t.tgenabled = 'O' and p.proname in
      ('rules_clock_bump', 'evidence_clock_bump') group by c.relname, p.proname) x`).split("\n").filter(Boolean); // 4i 8d 16u
    const found = new Map(rows.map((r) => { const [t, fn, b] = r.split(":"); return [`${t}:${fn}`, Number(b)]; }));
    expect(expected.filter(([t, fn]) => found.get(`${t}:${fn}`) !== 28).map(([t]) => t)).toEqual([]);
  });
});
