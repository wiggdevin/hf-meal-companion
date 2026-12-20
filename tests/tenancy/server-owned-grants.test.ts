// Refuses any non-local database before anything else runs.
import "./local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { claimsSql, plRefused, readDown, readUp, sqlOnly } from "./_grant-helpers";
import { account, asUser, dropAccounts } from "../helpers/world-db";

const MIGRATION = "20261231170000_server_owned_tables";
const [UP_RAW, DOWN_RAW] = [readUp(MIGRATION), readDown(MIGRATION)];
const SELECT_ONLY = ["target_profiles", "change_log", "change_seq", "health_sources", "user_settings"];
const attempt = (user: string, stmt: string) => {
  try {
    runSql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${user}'; `
      + `${claimsSql(user)} ${stmt}; rollback;`);
    return "ok";
  } catch (e) {
    const m = String(e);
    return /permission denied for table/.test(m) ? "denied" : /row-level security/.test(m) ? "rls" : m.slice(0, 300);
  }
};

describe(`${MIGRATION} (static)`, () => {
  const [UP, DOWN] = [sqlOnly(UP_RAW).replace(/\s+/g, " "), sqlOnly(DOWN_RAW).replace(/\s+/g, " ")];
  it("locks server tables select-only, scopes coach_messages and chat-cap guard, down stays closed", () => {
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain(`array[${SELECT_ONLY.map((t) => `'${t}'`).join(", ")}]`);
    expect(UP).toContain("revoke insert, update, delete, truncate on table public.%I from anon, authenticated");
    expect(UP).toContain("for select to authenticated using (user_id = (select auth.uid()))");
    expect(UP).toContain("revoke update, truncate on table public.coach_messages from anon, authenticated;");
    expect(UP).toMatch(/coach_messages_insert_user on public\.coach_messages for insert to authenticated with check /);
    expect(UP).toContain("(user_id = (select auth.uid()) and role = 'user'");
    expect(UP).not.toMatch(/coach_messages[^;]* for (all|update) /);
    expect(UP).toContain("if auth.uid() is not null and new.user_id is distinct from auth.uid() then return new;");
    for (const t of SELECT_ONLY) {
      expect(DOWN).not.toMatch(new RegExp(`grant [^;]*on table public\\.${t}\\b`));
      expect(DOWN).not.toMatch(new RegExp(`create policy [^;]* on public\\.${t}\\b`));
    }
    expect(DOWN).toContain("grant select, insert, update, delete on table public.coach_messages to authenticated;");
  });
});
describe.skipIf(!HAS_DB)(`${MIGRATION} (migrated schema)`, () => {
  let [a, b, thread] = ["", "", ""];
  beforeAll(() => {
    [a, b] = [account(), account()];
    thread = runSql(`insert into public.coach_threads (user_id, title, kind) values ('${a}', 'w018', 'chat') returning id`)
      .split("\n")[0];
  });
  afterAll(dropAccounts);
  it("grants: authenticated keeps select only on server tables and health_samples", () => {
    const out = runSql(`select c.relname || ':' || string_agg(p.priv, ',' order by p.priv) from pg_class c cross join `
      + "(values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv) where c.relnamespace = 'public'::regnamespace "
      + `and c.relname in (${[...SELECT_ONLY, "health_samples", "coach_messages"].map((t) => `'${t}'`).join(",")}) `
      + "and has_table_privilege('authenticated', c.oid, p.priv) group by c.relname order by c.relname").split("\n");
    expect(out).toEqual(["change_log:SELECT", "change_seq:SELECT", "coach_messages:DELETE,INSERT,SELECT",
      "health_samples:SELECT", "health_sources:SELECT", "target_profiles:SELECT", "user_settings:SELECT"]);
  });
  it("server tables refuse direct writes while allowing select and sync", () => {
    const src = runSql(`insert into public.health_sources (user_id, kind, token_hash, revoked_at) `
      + `values ('${a}', 'manual', '\\x0102', now()) returning id`).split("\n")[0];
    const denied = [...SELECT_ONLY.map((t) => `delete from public.${t} where user_id = '${a}'`),
      `insert into public.target_profiles (user_id, effective_from, kcal_train, kcal_rest, authored_by, mode, protein_g_min) `
        + `values ('${a}', current_date, 900, 900, 'user', 'grams', 0)`,
      `update public.target_profiles set kcal_train = 900 where user_id = '${a}'`,
      `insert into public.change_log (user_id, seq, entity, entity_key, rev, op, current) values `
        + `('${a}', 900000, 'target_profiles', 'x', 1, 'create', '{"kcal_train": 900}')`,
      `update public.change_log set current = '{}' where user_id = '${a}'`,
      `insert into public.change_seq (user_id, next_seq) values ('${a}', 1)`,
      `update public.change_seq set next_seq = 1 where user_id = '${a}'`,
      `insert into public.health_sources (user_id, kind, token_hash) values ('${a}', 'manual', '\\x0304')`,
      `update public.health_sources set revoked_at = null where id = '${src}'`,
      `insert into public.health_samples (user_id, source_id, type, start_time, end_time, tz, value, unit) values `
        + `('${a}', '${src}', 'weight', now(), now(), 'UTC', 70, 'kg')`,
      `update public.user_settings set day_marks_started_on = null where user_id = '${a}'`,
      `update public.user_settings set birth_year = 1990 where user_id = '${a}'`];
    for (const sql of denied) expect(attempt(a, sql), sql).toBe("denied");
    expect(attempt(b, `insert into public.user_settings (user_id, first_opened_at) values ('${b}', now())`)).toBe("denied");
    for (const t of ["target_profiles", "change_log", "health_sources"]) expect(attempt(a, `select count(*) from public.${t}`)).toBe("ok");
    const rev = runSql(`select rev from public.user_settings where user_id = '${a}'`);
    asUser(a, `select public.apply_sync_op('${a}', jsonb_build_object('op_id', gen_random_uuid(), 'entity', 'user_settings', `
      + `'entity_id', 'settings', 'kind', 'update', 'base_rev', ${rev}, 'payload', jsonb_build_object('onboarded_at', now()), `
      + `'client_ts', now()))`);
    expect(runSql(`select onboarded_at is not null from public.user_settings where user_id = '${a}'`)).toBe("t");
  });
  it("coach_messages allows only own question; coach_threads cap scoped to caller", () => {
    const ins = (cols: string, vals: string) => attempt(a, `insert into public.coach_messages `
      + `(thread_id, user_id, seq, content, ${cols}) values ('${thread}', '${a}', 1, 'hi', ${vals})`);
    expect([ins("role, tool_calls", `'user', '[]'`), ins("role, tool_calls", `'user', '{"attachments": [{"kind": "barcode"}]}'`),
    ]).toEqual(["ok", "ok"]);
    for (const [cols, vals] of [["role, tool_calls", `'assistant', '[]'`], ["role, tool_calls", `'tool', '[]'`],
      ["role, tool_calls", `'user', '{"actions": [{"actionId": "forged-1", "kind": "log_water"}]}'`],
      ["role, tool_calls", `'user', '{"tasteChips": {}}'`], ["role, model_id", `'user', 'gemini'`],
    ] as const) expect(ins(cols, vals), vals).toBe("rls");
    const own = runSql(`insert into public.coach_messages (thread_id, user_id, role, seq, content) `
      + `values ('${thread}', '${a}', 'assistant', 2, 'reply') returning id`).split("\n")[0];
    expect(attempt(a, `update public.coach_messages set tool_calls = '{"actions": []}' where id = '${own}'`)).toBe("denied");
    expect([attempt(a, `delete from public.coach_messages where id = '${own}'`), attempt(a, "select count(*) from public.coach_messages")])
      .toEqual(["ok", "ok"]);
    runSql(`begin; set local role service_role; insert into public.coach_messages (thread_id, user_id, role, seq, content, `
      + `tool_calls) values ('${thread}', '${a}', 'assistant', 3, 'served', '{"actions": []}'); rollback;`);
    runSql(`insert into public.coach_threads (user_id, title, kind) select '${b}', 'b-' || g, 'chat' from generate_series(1, 8) g`);
    expect(attempt(a, `insert into public.coach_threads (user_id, title, kind) values ('${b}', 'x', 'chat')`)).toBe("rls");
    runSql(`insert into public.coach_threads (user_id, title, kind) select '${a}', 'a-' || g, 'chat' from generate_series(1, 7) g`);
    expect(attempt(a, `insert into public.coach_threads (user_id, title, kind) values ('${a}', 'x', 'chat')`)).toMatch(/coach_chat_limit/);
    expect(() => runSql(`begin; set local role service_role; insert into public.coach_threads (user_id, title, kind) `
      + `values ('${b}', 'x', 'chat'); rollback;`)).toThrow(/coach_chat_limit/);
  });
  it("re-applying changes nothing; down restores only the coach update", () => {
    const out = runSql(["begin;", UP_RAW, DOWN_RAW, "set local role authenticated;",
      `select set_config('request.jwt.claim.sub', '${a}', true);`, claimsSql(a),
      `update public.coach_messages set content = content where user_id = '${a}';`,
      plRefused(`update public.user_settings set day_marks_started_on = null where user_id = '${a}'`, "settings"),
      plRefused(`delete from public.change_seq where user_id = '${a}'`, "seq"), "select 'down_done:true'; rollback;"].join("\n"));
    expect(out.split("\n")).toContain("down_done:true");
  });
});
