import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureUser, HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";

const sql = (p: string) => existsSync(p) ? readFileSync(p, "utf8") : "";
const NAME = "20261023090000_target_authority";
const pair = (n: string) => [sql(`supabase/migrations/${n}.sql`), sql(`supabase/migrations/down/${n}.down.sql`)];
const [UP, DOWN] = pair(NAME);
const [AP_UP, AP_DOWN] = pair("20261023090500_approve_proposal_via_revision");
const [TX_UP, TX_DOWN] = pair("20261023091000_target_revision_transactions");
const COLS = ["target_source", "training_macros", "rest_macros", "pin_training_kcal", "pin_rest_kcal", "pin_protein_g",
  "input_weight_kg", "input_weight_source", "input_training_weekdays", "input_activity_level", "input_goal", "formula_name"];

describe("target authority migrations", () => {
  it("adds nullable columns, atomic writer/change_log, and approval RPC; down restores cleanly", () => {
    expect(UP).toContain("alter table target_profiles");
    for (const c of COLS) {
      expect(UP).toContain(`add column ${c}`);
      expect(UP).not.toMatch(new RegExp(`add column ${c}[^,;]*not null`, "i"));
      expect(DOWN).toContain(`drop column ${c}`);
    }
    for (const s of ["target_source in ('derived','proposal','manual')", "input_weight_source in ('weigh-in','onboarding')",
      "create function write_target_revision", "coalesce(max(rev), 0) + 1", "insert into change_log", "'target_profiles'",
      "grant execute on function write_target_revision(uuid, jsonb)", "create or replace function approve_target_proposal",
      "'proposal'", "'adaptive-expenditure-v1'", "input_weight_kg"]) expect(UP).toContain(s);
    expect(DOWN.indexOf("create or replace function approve_target_proposal"))
      .toBeLessThan(DOWN.indexOf("alter table target_profiles"));
    expect(DOWN).toContain("drop function if exists write_target_revision(uuid, jsonb)");
    expect(DOWN).not.toContain("drop table target_profiles");
  });
  it("routes proposal approval and transactional pair retries through write_target_revision", () => {
    expect(AP_UP).toMatch(/write_target_revision\s*\(\s*p_user_id\s*,\s*v_payload\s*\)/i);
    expect(AP_UP).not.toMatch(/insert\s+into\s+target_profiles/i);
    expect(AP_UP).toContain("coalesce(v_active.carb_g_min, 100)");
    expect(AP_DOWN).toMatch(/insert\s+into\s+target_profiles/i);
    expect(AP_DOWN).not.toMatch(/write_target_revision\s*\(/i);
    for (const s of ["create function write_target_revision_pair", "write_target_revision(p_user_id, p_predecessor)",
      "write_target_revision(p_user_id, p_row)", "jsonb_build_object('predecessor'", "p_row->>'request_id'",
      "op_id = v_request_id", "v_request_id, to_jsonb(v_profile)"]) expect(TX_UP).toContain(s);
    expect(TX_DOWN).toContain("drop function if exists write_target_revision_pair(uuid, jsonb, jsonb)");
    expect(TX_DOWN).not.toContain("p_row->>'request_id'");
  });
});

describe.skipIf(!(HAS_BRANCH && HAS_DB))(`${NAME} on a live branch`, () => {
  it("writes sequential revisions, preserves explicit null pins, and rolls back cleanly", async () => {
    const user = await ensureUser("b");
    const pay = (k: number | null) => JSON.stringify({ effective_from: "2026-09-19", target_source: "manual",
      training_macros: { kcal: k ?? 2100, protein: 120, carbs: 225, fat: 80 }, rest_macros: { kcal: 1800, protein: 120,
        carbs: 150, fat: 80 }, pin_training_kcal: k, pin_rest_kcal: null, pin_protein_g: null, input_weight_kg: 60,
      input_weight_source: "onboarding", input_training_weekdays: [1, 3, 4, 5], input_activity_level: "moderate",
      input_goal: "recomp", formula_name: "profile-energy-v1" }).replaceAll("'", "''");
    const out = runSql(["begin;", DOWN, `delete from target_profiles where user_id = '${user.id}';`,
      `delete from change_log where user_id = '${user.id}' and entity = 'target_profiles';`, UP,
      `set local request.jwt.claims = '{"sub":"${user.id}","role":"authenticated"}';`, "set local role authenticated;",
      `select 'u1_first:' || (write_target_revision('${user.id}', '${pay(2300)}'::jsonb)->>'rev');`,
      `select 'u1_second:' || (write_target_revision('${user.id}', '${pay(null)}'::jsonb)->>'rev');`, "reset role;",
      `select 'u1_row:' || rev || '|' || coalesce(pin_training_kcal::text, 'null') || '|' || (training_macros->>'kcal') `
        + `from target_profiles where user_id = '${user.id}' order by rev desc limit 1;`,
      `select 'u1_feed:' || count(*) from change_log where user_id = '${user.id}' and entity = 'target_profiles';`, DOWN,
      `select 'u1_columns:' || count(*) from information_schema.columns where table_name = 'target_profiles' `
        + `and column_name in (${COLS.map((c) => `'${c}'`).join(",")});`,
      "select 'u1_writer:' || count(*) from pg_proc where proname = 'write_target_revision';", "rollback;"].join("\n"));
    for (const t of ["u1_first:1", "u1_second:2", "u1_row:2|null|2100", "u1_feed:2", "u1_columns:0", "u1_writer:0"]) {
      expect(out).toContain(t);
    }
  });
});
