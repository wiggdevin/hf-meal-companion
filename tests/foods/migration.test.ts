import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const UP = read("supabase/migrations/20261023090400_food_membership_v2.sql").toLowerCase();
const DOWN = read("supabase/migrations/down/20261023090400_food_membership_v2.down.sql").toLowerCase();
const NOTE_SYNC = read("supabase/migrations/20261204090000_food_note_sync.sql");
const RESULT_UP = read("supabase/migrations/20261205090000_food_membership_result.sql");
const RESULT_DOWN = read("supabase/migrations/down/20261205090000_food_membership_result.down.sql");
const fn = (sql: string) => {
  const s = sql.indexOf("create or replace function set_food_membership(");
  return sql.slice(s, sql.indexOf("  to authenticated, service_role;\n", s) + 34);
};

it("food membership migrations replace RPC cleanly, keep grants, and restore prior bodies on down", () => {
  for (const t of [
    "set_food_membership(p_user uuid, p_name_norm text, p_status text", "p_note text, p_rev bigint",
    "perform _sync_assert_caller(p_user)", "security definer set search_path = public",
    "p_status not in ('eats','avoid')", "v_catalog_limit", "greatest(50 - cardinality(v_user_refs), 0)",
    "v_refs := v_user_refs || v_catalog_refs", "pref.updated_at desc nulls last", "'updated'", "'truncated'",
    "delete from user_food_prefs", "on conflict (user_id, food_ref_id) do update",
    "food_membership_contradictions(p_user uuid)", "'partial'", "'conflict'",
    "count(family_refs.status) < count(*)", "eats_updated_at", "avoid_updated_at",
    "revoke execute on function food_membership_contradictions(uuid)",
  ]) expect(UP).toContain(t);
  for (const t of ["status in ('eats','avoid','neutral')", "food_membership_too_wide"]) expect(UP).not.toContain(t);
  for (const t of ["create or replace function set_food_membership", "food_membership_too_wide",
    "drop function if exists food_membership_contradictions(uuid)",
    "returns table (user_id uuid, name_norm text, row_count bigint, ref_ids uuid[]",
  ]) expect(DOWN).toContain(t);
  for (const t of ["drop table if exists food_membership_revisions", "drop column if exists note"]) expect(DOWN).not.toContain(t);
  const body = fn(RESULT_UP);
  expect(body.match(/into v_updated, v_notes_kept;/g)).toHaveLength(2);
  expect(body.indexOf("select jsonb_build_object('rev', membership.rev")).toBeGreaterThan(body.lastIndexOf("end if;"));
  expect(body.match(/jsonb_build_object\('rev'/g)).toHaveLength(1);
  for (const t of ["perform _sync_assert_caller(p_user)", "food_note_authority authority", "where membership.rev < excluded.rev",
    "revoke execute on function set_food_membership(uuid, text, text, text, bigint) from public, anon;",
  ]) expect(body).toContain(t);
  expect(fn(RESULT_DOWN)).toBe(fn(NOTE_SYNC));
});
