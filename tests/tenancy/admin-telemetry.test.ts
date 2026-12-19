import "./local-only";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, sortedRows, type LocalAccount }
  from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST as TIMINGS } from "@/app/api/timings/route";
import { POST as SIGNALS } from "@/app/api/foods/signals/route";
import { POST as ONBOARDING } from "@/app/api/onboarding/events/route";
const TABLES = ["client_timings", "food_signal_events", "onboarding_events"] as const;
const post = (acct: LocalAccount, path: string, body: unknown) =>
  authReq(acct, path, { body, headers: { "x-real-ip": "10.0.0.7" } });
describe.skipIf(!LOCAL_READY)("telemetry stores (canary)", () => {
  const canary = { run: crypto.randomUUID(), signal: crypto.randomUUID(), step: crypto.randomUUID() };
  const c = localPair("telemetry", routeAdmin, async ({ admin, b }) => {
    const now = new Date().toISOString();
    await mustInsert("client_timings", { user_id: b.id, run_id: canary.run, path: "barcode", step: "decode", ms: 7 }, admin);
    await mustInsert("food_signal_events", { user_id: b.id, client_event_id: canary.signal, slate_id: crypto.randomUUID(),
      at: now, local_date: now.slice(0, 10), surface: "plan_sheet", kind: "not_this", occasion: "lunch",
      chosen_key: "catalog:42", offered_keys: ["catalog:42"], ranking_version: "o2.1" }, admin);
    await mustInsert("onboarding_events", { user_id: b.id, client_event_id: canary.step, at: now,
      flow_version: "onboarding_v2", kind: "step_entered", step: "facts" }, admin);
  });
  const allOf = (owner: string) => Promise.all(TABLES.map((t) => sortedRows(t, owner, "*", c.admin)));
  it("A's posts land under A only, and B's canary rows are unchanged", async () => {
    const before = await allOf(c.b.id), at = new Date().toISOString(); resetRateLimits();
    expect((await TIMINGS(post(c.a, "/api/timings", {
      rows: [{ run_id: canary.run, path: "barcode", step: "lookup", ms: 11, at, user_id: c.b.id }] }))).status).toBe(202);
    expect((await SIGNALS(post(c.a, "/api/foods/signals", { events: [{ clientEventId: canary.signal,
      slateId: crypto.randomUUID(), at, localDate: at.slice(0, 10), surface: "swap_sheet", kind: "picked", occasion: "lunch",
      chosenKey: "catalog:42", offeredKeys: ["catalog:42"], rankingVersion: "o2.1" }] }))).status).toBe(202);
    const onboarding = await ONBOARDING(post(c.a, "/api/onboarding/events", { events: [{ clientEventId: canary.step,
      at, flowVersion: "onboarding_v2", kind: "step_entered", step: "allergy" }] }));
    expect([onboarding.status, await onboarding.json()]).toEqual([202, { accepted: 1, rejected: 0 }]);
    expect(await allOf(c.b.id)).toEqual(before);
    const mine = (await allOf(c.a.id)).map((rows) => rows.map((r) => JSON.parse(r) as Record<string, unknown>));
    expect(mine[0]).toEqual([expect.objectContaining({ user_id: c.a.id, run_id: canary.run, step: "lookup" })]);
    expect(mine[1]).toEqual([expect.objectContaining({ user_id: c.a.id, client_event_id: canary.signal, kind: "picked" })]);
    expect(mine[2]).toEqual([expect.objectContaining({ user_id: c.a.id, client_event_id: canary.step, step: "allergy" })]);
  });
  it("A's session client cannot write any of the three tables, for A or for B", async () => {
    const before = { a: await allOf(c.a.id), b: await allOf(c.b.id) };
    for (const owner of [c.a.id, c.b.id]) {
      expect((await c.a.client.from("client_timings").insert({ user_id: owner, run_id: crypto.randomUUID(),
        path: "barcode", step: "decode", ms: 1 })).error?.code).toBe("42501");
      expect((await c.a.client.rpc("record_onboarding_events_for", { p_user_id: owner, p_events: [{
        client_event_id: crypto.randomUUID(), at: new Date().toISOString(), flow_version: "onboarding_v2",
        kind: "step_entered", step: "facts" }] })).error?.code).toBe("42501");
    }
    expect({ a: await allOf(c.a.id), b: await allOf(c.b.id) }).toEqual(before);
  });
});
