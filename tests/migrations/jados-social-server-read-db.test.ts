/** JF-014: 20270117090000 grants service_role select on private social tables (rolled back). */
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { readMig, stripComments } from "./_sql-read";
import { privSql } from "./_mig-a-helpers";

const UP = readMig("20270117090000_jados_social_server_read.sql");
const TABLES = ["social_accounts", "social_metric_consents"];
describe("social server read grants, migration text", () => {
  it("grants select on the two tables and nothing else", () => {
    const stmts = stripComments(UP).split(";").map((s) => s.trim()).filter(Boolean);
    expect(stmts.filter((s) => !s.startsWith("set local"))).toEqual(TABLES.map((t) => `grant select on table public.${t} to service_role`));
  });
});
describe.skipIf(!HAS_DB)("social server read grants on a real database", () => {
  it.each(TABLES)("%s: no grant before, select only after", (t) => {
    const can = (p: string) => privSql("service_role", t, p, "table");
    const out = runSql(["begin;", `revoke all on table public.${t} from service_role;`, `select 'R:before:' || ${can("select")};`,
      UP, `select 'R:after:' || ${can("select")} || ':' || ${can("update")};`, "rollback;"].join("\n"));
    expect(out.split("\n").filter((l) => l.startsWith("R:"))).toEqual(["R:before:false", "R:after:true:false"]);
  });
});
