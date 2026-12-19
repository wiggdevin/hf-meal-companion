import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = process.cwd();
const up = (f: string) => readFileSync(path.join(root, "supabase/migrations", f), "utf8");
const down = (f: string) => readFileSync(path.join(root, "supabase/migrations/down", f), "utf8");
const [COACH, SCOPES] = ["20261001000000_phase7_coach.sql", "20261003000000_phase7_token_scopes.sql"];

it("Phase 7 migrations alter safely, backfill before not-null, pin constraints, and pair clean down scripts", () => {
  const sql = up(COACH);
  expect(sql).not.toMatch(/create table (if not exists )?(coach_threads|coach_messages|constraint_profiles)/i);
  for (const col of ["kind", "rev", "last_message_at", "deleted_at"]) expect(sql).toContain(`alter table coach_threads add column ${col}`);
  for (const col of ["user_id", "deflected", "model_id", "ai_call_id", "seq"]) expect(sql).toContain(`alter table coach_messages add column ${col}`);
  expect(sql).toContain("alter table constraint_profiles add column updated_at");
  expect(sql.indexOf("update coach_messages m set user_id")).toBeGreaterThan(-1);
  expect(sql.indexOf("update coach_messages m set user_id")).toBeLessThan(sql.indexOf("alter column user_id set not null"));
  expect(sql.indexOf("row_number() over")).toBeLessThan(sql.indexOf("alter column seq set not null"));
  expect(sql).toContain("create unique index coach_threads_one_weekly on coach_threads (user_id)");
  expect(sql).toContain("where kind = 'weekly_review' and deleted_at is null");
  expect(sql).toContain("add constraint coach_messages_thread_seq unique (thread_id, seq)");
  expect(sql).not.toMatch(/ai_calls_purpose_check/);
  expect(up(SCOPES)).toContain("check (scopes <@ array['read','log:write','constraints:write']::text[])");
  const dCoach = down("20261001000000_phase7_coach.down.sql");
  expect(dCoach).toContain("drop column if exists seq"); expect(dCoach).not.toMatch(/drop table/i);
  expect(down("20261003000000_phase7_token_scopes.down.sql")).toContain("drop constraint if exists api_tokens_scopes_known");
});
