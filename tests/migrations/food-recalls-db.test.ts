/** Phase 20 2a: 20270112090100 `food_recalls` on real Postgres (rolled back). */
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair } from "./_sql-read";
import { asAuthDo, seededR } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20270112090100_food_recalls.sql");
const [A, T] = ["a0000000-0000-4000-8000-0000000000a2", "public.food_recalls"];
const seeded = (...s: string[]) => seededR(runSql(`select to_regclass('${T}') is not null;`) === "t" ? "" : UP,
  [[A, "p20-recall-a@meal-companion.test"]], s);
const ins = (n: string, codes: string) => `insert into ${T} (recall_number,gtin14) values ('${n}',${codes});`;
const row = (n: string, code: string, at: string) => `{"recall_number":"${n}","gtin14":["${code}"],"reason":"r","fetched_at":"${at}"}`;
const ups = (rows: string) => `select public.upsert_food_recalls('[${rows}]'::jsonb);`;
const tryExc = (exc: string, stmt: string, ok: string, bad: string) =>
  `begin ${stmt} insert into r values ('${ok}'); exception when ${exc} then insert into r values ('${bad}'); end;`;

describe.skipIf(!HAS_DB)("food recalls migration (rolled back)", () => {
  it("enforces read-only sessions, service_role upsert, 14-digit GTINs, fetched_at guard, atomicity & down", () => {
    expect(seeded(ins("T-1-2026", "'{00036000291452}'"), asAuthDo(A, [
      `insert into r select 'read:' || count(*) from ${T} where recall_number='T-1-2026';`,
      tryExc("insufficient_privilege", `insert into ${T} (recall_number) values ('T-2-2026');`, "insert:allowed", "insert:refused"),
      tryExc("insufficient_privilege", `update ${T} set reason='x';`, "update:allowed", "update:refused"),
      tryExc("insufficient_privilege", "perform public.upsert_food_recalls('[]'::jsonb);",
        "authenticated:allowed", "authenticated:refused")].join("\n"))))
      .toEqual(["read:1", "insert:refused", "update:refused", "authenticated:refused"]);
    const bad = (c: string) => `do $$ begin ${tryExc("check_violation", ins("T-9-2026", c), "allowed", "refused")} end $$;`;
    expect(seeded(bad("'{036000291452}'"), bad("'{00036000291452,abc}'"), bad("'{\"00036000291452,00694161259119\"}'"),
      bad("array['00036000291452',null]"), bad("'{}'"))).toEqual(["refused", "refused", "refused", "refused", "allowed"]);
    expect(seeded(ins("T-3-2026", "'{00036000291452,00694161259119}'"),
      `insert into r select recall_number from ${T} where gtin14 && array['00694161259119'];`)).toEqual(["T-3-2026"]);
    const long = "x".repeat(30000);
    expect(seeded(ups(row("T-5-2026", "00036000291452", "2026-10-02T00:00:00Z")),
      ups(row("T-5-2026", "00694161259119", "2026-10-01T00:00:00Z")),
      `insert into r select gtin14[1] from ${T} where recall_number='T-5-2026';`,
      ups(row("T-5-2026", "00694161259119", "2026-10-03T00:00:00Z")),
      `insert into r select gtin14[1] from ${T} where recall_number='T-5-2026';`,
      ups(`{"recall_number":"T-6-2026","gtin14":[],"code_info":"${long}","fetched_at":"2026-10-03T00:00:00Z"}`),
      `insert into r select char_length(code_info)::text from ${T} where recall_number='T-6-2026';`))
      .toEqual(["00036000291452", "00694161259119", "30000"]);
    const batch = `[${row("T-7-2026", "00036000291452", "2026-10-02T00:00:00Z")},${row("T-8-2026", "bad", "2026-10-02T00:00:00Z")}]`;
    expect(seeded(`do $$ begin begin perform public.upsert_food_recalls('${batch}'::jsonb); exception when check_violation then ` +
      `insert into r values ('refused'); end; insert into r select count(*)::text from ${T} ` +
      "where recall_number in ('T-7-2026','T-8-2026'); end $$;")).toEqual(["refused", "0"]);
    expect(seeded(DOWN, `insert into r select (to_regclass('${T}') is null)::text;`)).toEqual(["true"]);
  });
});
