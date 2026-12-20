// Phase 18 W11 (20261227090000): shopping_focus column guards, service-role RPCs, CAS undo, down.
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { asRole, cnt, fnExec, migPair, rec, seededR, txLines } from "./_mig-b-helpers";

const [UP, DOWN] = migPair("20261227090000_shopping_focus.sql");
const [A, ACTS] = ["a0000000-0000-4000-8000-0000000000f1", "create temp table acts (n int, a uuid) on commit drop;"];
const has = () => runSql(`select ${cnt("information_schema.columns",
  "table_schema = 'public' and table_name = 'user_settings' and column_name = 'shopping_focus_until'")}`) !== "0";
const seeded = (...stmts: string[]) => seededR({ mig: UP, has, users: [[A, "w11-a@meal-companion.test"]],
  extra: [`insert into user_settings (user_id, first_opened_at, rev) values ('${A}', now(), 1);`] }, stmts);
const setInto = (n: number, u: string) => `insert into acts select ${n}, (public.shopping_focus_set('${A}', ${u}) ->> 'actionId')::uuid;`;
const undo = (n: number) => `public.shopping_focus_undo('${A}', (select a from acts where n = ${n})) ->> 'status'`;
const until = `(select shopping_focus_until::text from user_settings where user_id = '${A}')`;
const col = (c: string, v: string) => `do $$ begin begin ${asRole(A, "authenticated", "perform")} update public.user_settings set ${c} = ${v} ` +
  `where user_id = '${A}'; reset role; insert into r values ('${c}:allowed'); ` +
  `exception when insufficient_privilege then insert into r values ('${c}:refused'); end; end $$;`;
describe.skipIf(!HAS_DB)("shopping focus migration (rolled back)", () => {
  it.each([
    // W018 made user_settings select-only; restore owner UPDATE inside this tx to test the column guard itself.
    ["refuses a direct authenticated write of each focus column", [
      "grant update on public.user_settings to authenticated; create policy user_settings_test_update on public.user_settings " +
        "for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));",
      col("first_opened_at", "first_opened_at"), col("shopping_focus_until", "now() + interval '400 days'"),
      col("shopping_focus_action", "gen_random_uuid()"), col("shopping_focus_previous", "now()")],
      ["first_opened_at:allowed", "shopping_focus_until:refused", "shopping_focus_action:refused", "shopping_focus_previous:refused"]],
    ["lets authenticated execute neither function, and refuses an end past 31 days", [
      rec(fnExec("authenticated", "public.shopping_focus_set(uuid,timestamptz)")),
      rec(fnExec("authenticated", "public.shopping_focus_undo(uuid,uuid)")),
      rec(fnExec("service_role", "public.shopping_focus_set(uuid,timestamptz)")),
      `do $$ begin perform public.shopping_focus_set('${A}', now() + interval '40 days'); insert into r values ('far:allowed'); ` +
        `exception when invalid_parameter_value then insert into r values ('far:refused'); end $$;`],
      ["false", "false", "true", "far:refused"]],
    ["serializes two writes and undoes compare-and-set, never over a later choice", [ACTS,
      setInto(1, "'2026-10-20T00:00:00Z'::timestamptz"), setInto(2, "'2026-10-25T00:00:00Z'::timestamptz"),
      rec(`(select shopping_focus_previous::text from user_settings where user_id = '${A}')`),
      rec(undo(1)), rec(until), rec(undo(2)), rec(until), rec(undo(2)), rec(until)],
      ["2026-10-20 00:00:00+00", "superseded", "2026-10-25 00:00:00+00",
        "undone", "2026-10-20 00:00:00+00", "superseded", "2026-10-20 00:00:00+00"]],
    ["an Undo after a later off writes nothing",
      [ACTS, setInto(1, "now() + interval '3 days'"), setInto(2, "null"), rec(undo(1)), rec(`${until} is null`)], ["superseded", "true"]],
    ["answers no_settings for an account without a settings row",
      [rec("public.shopping_focus_set('b0000000-0000-4000-8000-0000000000f2', null) ->> 'status'")], ["no_settings"]],
  ])("%s", (_n, stmts, want) => expect(seeded(...stmts)).toEqual(want));
  it("the down file removes every object it added", () => expect(txLines(/^\d+$/, has() ? "" : UP, DOWN,
    `select ${cnt("information_schema.columns",
      "table_schema = 'public' and table_name = 'user_settings' and column_name like 'shopping_focus%'")};`,
    `select ${cnt("pg_proc", "proname in ('shopping_focus_set', 'shopping_focus_undo', 'user_settings_shopping_focus_guard')")};`))
    .toEqual(["0", "0"]));
});
