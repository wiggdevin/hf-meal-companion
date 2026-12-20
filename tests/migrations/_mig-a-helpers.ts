/** Slice-local helpers for tests/migrations/* (Slice 2). */
import { expect } from "vitest";
import { adminClient, runSql } from "../helpers/supabase";
import { sqlCode } from "./_sql-read";

export const TODAY_UTC = "(now() at time zone 'utc')::date";
export const SPEND_T = "public.ai_spend_reservations";
export const SPEND_UD = "public.ai_spend_user_days";
export const SPEND_GD = "public.ai_spend_global_days";
export const sqlNum = (sql: string) => Number(runSql(sql));
export const hasAll = (t: string, ns: readonly string[]) => { for (const n of ns) expect(t).toContain(n); };
export const expectTimeouts = (fs: readonly string[]) => {
  for (const f of fs) hasAll(f, ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';"]);
};
export const privSql = (role: string, obj: string, priv: string, kind: "function" | "table" = "function") =>
  `has_${kind}_privilege('${role}', 'public.${obj}', '${priv}')`;
export const fnBody = (sql: string, name: string): string => {
  const [c, start] = [sqlCode(sql), sqlCode(sql).search(new RegExp(`create (or replace )?function public\\.${name}\\(`))];
  expect(start, `${name} is defined`).toBeGreaterThan(-1);
  const next = c.slice(start + 10).search(/create (or replace )?function /);
  return next === -1 ? c.slice(start) : c.slice(start, start + 10 + next);
};
export const expectRoundTrip = (down: string, up: string, expr: string) => {
  const out = runSql(`begin; ${down}\nselect ${expr} is null; ${up}\nselect ${expr} is not null; rollback;`);
  expect(out.split("\n").filter((l) => l === "t" || l === "f")).toEqual(["t", "t"]);
};
export const resetSpend = (users: readonly string[], extra = "") => {
  const [ids, rows] = [users.map((u) => `'${u}'`).join(","), users.map((u) => `('${u}',${TODAY_UTC},0)`).join(",")];
  const head = extra === "*" ? `delete from ${SPEND_T}; delete from ${SPEND_UD};`
    : `delete from ${SPEND_T} where user_id in (${ids}); delete from ${SPEND_UD} where user_id in (${ids}); ${extra}`;
  runSql(`${head} delete from ${SPEND_GD}; insert into ${SPEND_GD} (day,shard,spent_usd) select ${TODAY_UTC},g,0 ` +
    `from generate_series(0,15) g; insert into ${SPEND_UD} (user_id,day,spent_usd) values ${rows};`);
};
export const dropSpend = (users: readonly string[], extra = "") => {
  resetSpend(users, extra);
  runSql(`delete from ${SPEND_UD} where user_id in (${users.map((u) => `'${u}'`).join(",")}); delete from ${SPEND_GD}`);
};
export const rpcOk = async <T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await adminClient().rpc(fn, args); if (error) throw new Error(error.message); return data as T;
};
export type SpendReserve = {
  reservation_id: string | null; allowed: boolean; reason: string | null; user_committed_usd?: number; global_committed_usd?: number;
};
export type SplitOpts = { userCap?: number; globalCap?: number; backgroundCap?: number; reserveUsd?: number };
export const expectCap = (res: readonly SpendReserve[], allowed: number, reason: string) => {
  expect(res.filter((r) => r.allowed)).toHaveLength(allowed);
  expect(res.filter((r) => !r.allowed).every((r) => r.reason === reason)).toBe(true);
};
export const reserveSplit = async (u: string, amt: number, bg: boolean, o: SplitOpts = {}) =>
  (await rpcOk<SpendReserve[]>("ai_spend_reserve_split", { p_user_id: u, p_amount_usd: amt, p_user_cap_usd: o.userCap ?? 2,
    p_global_cap_usd: o.globalCap ?? 1000, p_ttl_seconds: 300, p_background: bg, p_background_cap_usd: o.backgroundCap ?? 10,
    p_interactive_reserve_usd: o.reserveUsd ?? 1 }))[0];
export const reserveBasic = async (u: string, amt: number, uCap: number, gCap: number) =>
  (await rpcOk<SpendReserve[]>("ai_spend_reserve", { p_user_id: u, p_amount_usd: amt, p_user_cap_usd: uCap,
    p_global_cap_usd: gCap, p_ttl_seconds: 300 }))[0];
export const settleSpend = (id: string, actual: number) =>
  rpcOk<boolean>("ai_spend_settle", { p_reservation_id: id, p_actual_usd: actual });
export const sweepSpend = (max = 2000) => rpcOk<number>("ai_spend_sweep", { p_max: max });
export const userSpent = (u: string) => sqlNum(`select spent_usd from ${SPEND_UD} where user_id='${u}' and day=${TODAY_UTC}`);
export const expireHold = (id: string | null) =>
  runSql(`update ${SPEND_T} set expires_at=now()-interval '1 second' where id='${id}'`);
export const seededR = (prelude: string, users: readonly [string, string][], stmts: readonly string[]) => runSql([
  "begin;", prelude, `insert into auth.users (id,email) values ${users.map(([id, e]) => `('${id}','${e}')`).join(",")};`,
  "create temp table r (v text, n serial) on commit drop;",
  "grant all on r to authenticated; grant usage on sequence r_n_seq to authenticated;",
  ...stmts, "select 'R:' || v from r order by n;", "rollback;"].join("\n"))
  .split("\n").filter((l) => l.startsWith("R:")).map((l) => l.slice(2));
export const asAuthDo = (u: string, body: string) => `do $$ declare n integer; begin
  perform set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true);
  set local role authenticated;\n${body}\nreset role;\nend $$;`;
