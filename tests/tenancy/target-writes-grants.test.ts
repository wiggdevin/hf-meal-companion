// Refuses any non-local database before anything else runs.
import "./local-only";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { claimsSql, expectRevoked, fnExecSql, plRefused, readDown, readUp, sqlOnly } from "./_grant-helpers";

const MIGRATION = "20261228090000_target_writes_service_role_only";
const NAMES = ["write_target_revision", "write_target_revision_if_active",
  "write_target_revision_pair", "approve_target_proposal"] as const;
const SIGS = ["write_target_revision(uuid, jsonb)", "write_target_revision_if_active(uuid, jsonb, uuid, bigint)",
  "write_target_revision_pair(uuid, jsonb, jsonb)", "approve_target_proposal(uuid, uuid)"] as const;
const [UP_RAW, DOWN_RAW] = [readUp(MIGRATION), readDown(MIGRATION)];

describe(`${MIGRATION} (static)`, () => {
  const [UP, DOWN] = [sqlOnly(UP_RAW).replace(/\s+/g, " "), sqlOnly(DOWN_RAW).replace(/\s+/g, " ")];
  it("revokes client roles, keeps service_role under lock timeout, touches no bodies", () => {
    expect(UP).toContain("set local lock_timeout = '3s';");
    expectRevoked(UP, SIGS);
    expect(UP).not.toMatch(/create (or replace )?function|alter function|drop function/i);
    expect(UP).not.toMatch(/grant [^;]*\bto\b[^;]*\b(authenticated|anon|public)\b/i);
    expect(DOWN).not.toMatch(/grant [^;]*\bto\b [^;]*\b(authenticated|anon|public)\b/i);
  });
});
describe.skipIf(!HAS_DB)(`${MIGRATION} (database, rolled back)`, () => {
  const all = (role: string, v: boolean) => `${role}:approve_target_proposal=${v},write_target_revision=${v},`
    + `write_target_revision_if_active=${v},write_target_revision_pair=${v}`;
  it("client roles lose EXECUTE; service_role keeps it; SQL callers stay definer", () => {
    const sub = "00000000-0000-4000-8000-0000000000a1";
    const out = runSql(["begin;", UP_RAW, UP_RAW,
      ...["authenticated", "anon", "public", "service_role"].map((r) => fnExecSql(r, r, NAMES)),
      "select 'definer:' || bool_and(p.prosecdef) from pg_proc p where p.oid in ("
        + "'public.write_target_revision_if_active(uuid,jsonb,uuid,bigint)'::regprocedure, "
        + "'public.write_target_revision_pair(uuid,jsonb,jsonb)'::regprocedure, "
        + "'public.approve_target_proposal(uuid,uuid)'::regprocedure);", "set local role authenticated;", claimsSql(sub),
      plRefused(`perform write_target_revision('${sub}', '{}'::jsonb)`, "write"),
      plRefused(`perform write_target_revision_if_active('${sub}', '{}'::jsonb, null, null)`, "if_active"),
      plRefused(`perform write_target_revision_pair('${sub}', '{}'::jsonb, '{}'::jsonb)`, "pair"),
      plRefused(`perform approve_target_proposal('${sub}', gen_random_uuid())`, "approve"),
      "reset role; select 'scenario_done:true'; rollback;"].join("\n"));
    expect(out.split("\n")).toEqual(expect.arrayContaining([all("authenticated", false), all("anon", false), all("public", false),
      all("service_role", true), "definer:true", "scenario_done:true", ]));
  });
});
