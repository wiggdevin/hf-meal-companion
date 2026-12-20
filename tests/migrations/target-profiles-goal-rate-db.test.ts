// W074 (20270104100000 / 20270104100100): preset CHECK on target_profiles.goal_rate_bp_week.
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { cnt, expectLiveSafe, ins, readDown, readMig, seedUsers, sqlCode, tx } from "./_mig-b-helpers";

const NAMES = ["20270104100000_target_profiles_goal_rate_check", "20270104100100_target_profiles_goal_rate_check_validate"];
const [up, down] = [(n: string) => readMig(`${n}.sql`), (n: string) => readDown(`${n}.down.sql`)];
const PRESETS = "check (goal_rate_bp_week in (-75, -50, -25, 0, 10, 20, 25))";
describe("target_profiles goal rate check migrations (static)", () => {
  it("are live-safe: timeouts, NOT VALID first, VALIDATE in the follow-up", () => {
    for (const n of NAMES) expectLiveSafe(up(n), /set local statement_timeout = '(30|120)s';/);
    const [first, second] = NAMES.map((n) => sqlCode(up(n)));
    expect(first).toContain(PRESETS); expect(first).toContain("not valid;");
    expect(first).not.toMatch(/validate constraint|\bupdate\b/i);
    expect(second).toContain("validate constraint target_profiles_goal_rate_bp_week_check;");
    expect(second).not.toMatch(/\bupdate public\.|\bdelete from\b/i);
  });
  it("uses the same preset set as user_settings and the app", () => expect(readMig("20261029090000_rate_goals.sql")).toContain(PRESETS));
  it("has a down file for each", () => { for (const n of NAMES) expect(down(n).length).toBeGreaterThan(0); });
});
describe.skipIf(!HAS_DB)("target_profiles goal rate check (database, rolled back)", () => {
  const owner = "00000000-0000-4000-8000-0000000007a4";
  const row = (d: string, r: number) => ins("public.target_profiles", "user_id, effective_from, kcal_train, kcal_rest, " +
    "authored_by, mode, protein_g, fat_g, carb_g, protein_g_min, goal_rate_bp_week",
    `'${owner}', '${d}', 2200, 2000, 'user', 'grams', 150, 60, 200, 100, ${r}`);
  const base = (r: number) =>
    [seedUsers([[owner, "w074-migration@meal-companion.test"]]), down(NAMES[1]), down(NAMES[0]), row("2026-01-01", r)];
  it("an off-preset insert fails; a preset insert and an existing row still read", () => {
    const b = [...base(0), up(NAMES[0]), up(NAMES[1])];
    expect(tx(...b, row("2026-01-02", -50), `select 'rows:' || ${cnt("public.target_profiles", `user_id = '${owner}'`)};`))
      .toContain("rows:2");
    expect(tx(...b, "select 'old:' || goal_rate_bp_week from public.target_profiles where effective_from = '2026-01-01';"))
      .toContain("old:0");
    expect(() => tx(...b, row("2026-01-03", -30))).toThrow(/target_profiles_goal_rate_bp_week_check/);
  });
  it("the NOT VALID file alone already rejects a new off-preset insert and keeps old rows", () => {
    const b = [...base(-30), up(NAMES[0])];
    expect(() => tx(...b, row("2026-01-02", -30))).toThrow(/target_profiles_goal_rate_bp_week_check/);
    expect(tx(...b, `select 'kept:' || ${cnt("public.target_profiles", `user_id = '${owner}'`)};`)).toContain("kept:1");
  });
  it("validation names the problem when a legacy row holds another rate", () =>
    expect(() => tx(...base(-30), up(NAMES[0]), up(NAMES[1]))).toThrow(/outside the presets/));
});
