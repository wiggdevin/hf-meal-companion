/**
 * JF-014 (supabase/migrations/20270117090000_jados_social_server_read.sql): the server role can read
 * the two private social tables even when the project gives new tables no default grant.
 *
 * The test database re-grants everything (supabase/seed/test_helpers.sql), which hides a missing
 * grant, so the second half takes the grant away first. It needs SUPABASE_TEST_DB_URL and rolls back.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270117090000_jados_social_server_read.sql", "utf8");
const TABLES = ["social_accounts", "social_metric_consents"];

describe("social server read grants, migration text", () => {
  it("grants select on the two tables and nothing else", () => {
    const statements = UP.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
    expect(statements.filter((s) => !s.startsWith("set local"))).toEqual(
      TABLES.map((table) => `grant select on table public.${table} to service_role`),
    );
  });
});

describe.skipIf(!HAS_DB)("social server read grants on a real database", () => {
  it.each(TABLES)("%s: no grant before, select only after", (table) => {
    const can = (privilege: string) => `has_table_privilege('service_role', 'public.${table}', '${privilege}')`;
    const out = runSql([
      "begin;",
      `revoke all on table public.${table} from service_role;`,
      `select 'R:before:' || ${can("select")};`,
      UP,
      `select 'R:after:' || ${can("select")} || ':' || ${can("update")};`,
      "rollback;",
    ].join("\n"));
    expect(out.split("\n").filter((line) => line.startsWith("R:"))).toEqual(["R:before:false", "R:after:true:false"]);
  });
});
