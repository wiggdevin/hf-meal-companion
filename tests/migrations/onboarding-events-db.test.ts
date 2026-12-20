// #18 / W070: onboarding_event_shape_valid CHECK (20261226090200) and record_onboarding_events_for.
import "../tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { assertLocalTargets } from "../tenancy/target-guard";
import { cnt, readMig } from "./_mig-b-helpers";

const UP = readMig("20261226090200_onboarding_events.sql");
const FN = UP.slice(UP.indexOf("create function public.onboarding_event_shape_valid"),
  UP.indexOf("comment on function public.onboarding_event_shape_valid"));
const T = "public.onboarding_events";
describe("20261226090200 onboarding_event_shape_valid (text)", () => {
  it("never leaves a bare `case` to hand SQL NULL to the CHECK: the whole result is coalesced false",
    () => expect(FN).toMatch(/coalesce\(\s*case p_kind/));
  it("has no invalid multi-value WHEN branch (`when 'a', 'b' then`), which Postgres' simple CASE rejects",
    () => expect(FN).not.toMatch(/when\s+'[a-zA-Z_]+'\s*,\s*'[a-zA-Z_]+'\s+then/));
  it("gives step_left and step_abandoned their own WHEN branch",
    () => { expect(FN).toMatch(/when 'step_left' then/); expect(FN).toMatch(/when 'step_abandoned' then/); });
});
describe.skipIf(!HAS_BRANCH || !HAS_DB)("onboarding_events shape (database)", () => {
  let a: TestUser;
  const clear = () => runSql(`delete from ${T} where user_id = '${a.id}'`);
  const nWhere = (w: string) => runSql(`select ${cnt(T, w)}`);
  const ev = (kind: string, step: string | null, duration_ms?: number) => ({ client_event_id: crypto.randomUUID(),
    at: new Date().toISOString(), flow_version: "onboarding_v2", kind, step, user_id: a.id,
    ...(duration_ms !== undefined ? { duration_ms } : {}) });
  beforeAll(async () => { assertLocalTargets(); a = await ensureUser("a"); clear(); });
  afterAll(() => clear());
  it.each([
    ["refuses step_left with no step (23514)", "step_left", null, 1000, "23514", "user"],
    ["refuses step_entered carrying a duration (23514)", "step_entered", "facts", 500, "23514", null],
    ["still accepts a well-shaped step_left row", "step_left", "facts", 1000, null, "id"],
    ["still accepts a well-shaped step_abandoned row", "step_abandoned", "intro", 0, null, "id"],
  ] as const)("%s", async (_n, kind, step, duration_ms, code, chk) => {
    const row = ev(kind, step, duration_ms);
    expect((await adminClient().from("onboarding_events").insert(row)).error?.code ?? null).toBe(code);
    if (code === "23514" && chk === "user") expect(nWhere(`user_id = '${a.id}'`)).toBe("0");
    if (!code) expect(nWhere(`client_event_id = '${row.client_event_id}'`)).toBe("1");
  });
  it("refuses a direct authenticated insert with 42501 (W070)", async () => {
    const row = ev("step_entered", "facts");
    expect((await (await userClient(a)).from("onboarding_events").insert(row)).error?.code).toBe("42501");
    expect(nWhere(`client_event_id = '${row.client_event_id}'`)).toBe("0");
  });
  it("record_onboarding_events_for stores under the given user, skips a bad shape and dedupes a retry", async () => {
    const good = { client_event_id: crypto.randomUUID(), at: new Date().toISOString(),
      flow_version: "onboarding_v2", kind: "step_entered", step: "facts" };
    const first = await adminClient().rpc("record_onboarding_events_for",
      { p_user_id: a.id, p_events: [good, { ...good, client_event_id: crypto.randomUUID(), kind: "step_left" }] });
    const again = await adminClient().rpc("record_onboarding_events_for", { p_user_id: a.id, p_events: [good, good] });
    expect([first.error, first.data, again.data]).toEqual([null, [{ inserted: 1, duplicates: 0, rejected: 1 }],
      [{ inserted: 0, duplicates: 2, rejected: 0 }]]);
    expect(runSql(`select user_id || '|' || count(*) from ${T} where client_event_id = '${good.client_event_id}' ` +
      "group by user_id")).toBe(`${a.id}|1`);
  });
});
