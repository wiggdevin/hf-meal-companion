/** Shared SQL, privilege, and rolled-back fixture helpers for tests/migrations slice B. */
import { expect } from "vitest";
import { runSql } from "../helpers/supabase";
export { migPair, readDown, readMig, sqlCode } from "./_sql-read";

export const rec = (expr: string) => `insert into r select (${expr})::text;`;
export const cnt = (tbl: string, where: string) => `(select count(*) from ${tbl} where ${where})`;
export const attempt = (l: string, sql: string, ex = "others") => `do $$ begin ${sql} insert into r values ('${l}:allowed'); ` +
  `exception when ${ex} then insert into r values ('${l}:refused'); end $$;`;
export const tryPriv = (l: string, sql: string) => `begin ${sql} insert into r values ('${l}:allowed'); ` +
  `exception when insufficient_privilege then insert into r values ('${l}:refused'); end;`;
export const asRole = (u: string, role = "authenticated", verb: "select" | "perform" = "select") =>
  `${verb} set_config('request.jwt.claims', '{"sub":"${u}","role":"${role}"}', true); set local role ${role};`;
export const asUser = (u: string, body: string) => `do $$ begin ${asRole(u, "authenticated", "perform")} ${body} reset role; end $$;`;
export const fnExec = (role: string, fn: string) => `has_function_privilege('${role}', '${fn}', 'execute')`;
export const tblPriv = (role: string, tbl: string, priv: string) => `has_table_privilege('${role}', '${tbl}', '${priv}')`;
export const sqlJson = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
export const firstRow = (sql: string) => runSql(sql).split("\n")[0];
export const seq = <T,>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i));
export const rxLines = (out: string, rx: RegExp) => out.split("\n").filter((l) => rx.test(l));
export const seedUsers = (us: readonly [string, string][]) =>
  `insert into auth.users (id, email) values ${us.map(([id, e]) => `('${id}', '${e}')`).join(", ")};`;
export const tx = (...stmts: string[]) => runSql(["begin;", ...stmts, "rollback;"].join("\n"));
export const txLines = (rx: RegExp, ...stmts: string[]) => rxLines(tx(...stmts), rx);
export const ins = (t: string, cols: string, vals: string) => `insert into ${t} (${cols}) values (${vals});`;
export const expectLiveSafe = (sql: string, stmt: string | RegExp = "30s") => {
  expect(sql).toContain("set local lock_timeout = '3s';");
  if (typeof stmt === "string") expect(sql).toContain(`set local statement_timeout = '${stmt}';`); else expect(sql).toMatch(stmt);
};
export const expectSvcOnly = (sql: string, fn: string, verb = "revoke all") => {
  expect(sql).toContain(`${verb} on function ${fn} from public, anon, authenticated;`);
  expect(sql).toContain(`grant execute on function ${fn} to service_role;`);
};
export function seededR(
  cfg: { mig?: string; has?: () => boolean; users: readonly [string, string][]; extra?: string[]; grantR?: boolean }, stmts: string[],
): string[] {
  const [head, grant] = [cfg.mig && !(cfg.has?.() ?? false) ? cfg.mig : "", cfg.grantR ? "grant all on r to authenticated;" : ""];
  return txLines(/^R:/, head, seedUsers(cfg.users), ...(cfg.extra ?? []), "create temp table r (v text) on commit drop;",
    grant, ...stmts, "select 'R:' || v from r;").map((l) => l.slice(2));
}
