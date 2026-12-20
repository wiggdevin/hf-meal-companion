// Migration 20261217120300: claim_job_cursor lease lifecycle and server-only privileges.
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { fnExec, tblPriv } from "./_mig-b-helpers";

const JOB = `test-${randomUUID()}`;
const claim = (owner: string, s = 360, restart = false) => runSql(
  `select coalesce(after_key, '-') || '|' || listed || '|' || (array_length(retry_keys, 1) is not null) ` +
  `|| '|' || done from public.claim_job_cursor('${JOB}', 'p', '${owner}', ${s}, ${restart})`);
describe.skipIf(!HAS_DB)("claim_job_cursor (S3 pass lease)", () => {
  afterAll(() => { runSql(`delete from public.job_cursors where job = '${JOB}'`); });
  it("leases once, refuses a live lease, hands over a lapsed one, and restarts on request", () => {
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    expect([claim(a), claim(b)]).toEqual(["-|false|false|false", ""]);
    runSql(`update public.job_cursors set after_key = 'k9', listed = true, retry_keys = '{k3}', ` +
      `lease_owner = null, lease_until = null where job = '${JOB}' and period = 'p' and lease_owner = '${a}'`);
    expect(claim(b, 1)).toBe("k9|true|true|false");
    runSql(`update public.job_cursors set lease_until = now() - interval '1 second' where job = '${JOB}'`);
    expect([claim(c), runSql(`select lease_owner from public.job_cursors where job = '${JOB}'`)]).toEqual(["k9|true|true|false", c]);
    runSql(`update public.job_cursors set lease_owner = null, lease_until = null where job = '${JOB}'`);
    expect(claim(a, 360, true)).toBe("-|false|false|false");
  });
  it("is server-only: no client role can read the table or run the claim", () => {
    const fn = "public.claim_job_cursor(text, text, uuid, integer, boolean)";
    expect(runSql(`select ${tblPriv("authenticated", "public.job_cursors", "select")} || '|' || ` +
      `${tblPriv("anon", "public.job_cursors", "select")} || '|' || ${fnExec("authenticated", fn)} || '|' || ` +
      fnExec("service_role", fn))).toBe("false|false|false|true");
  });
});
