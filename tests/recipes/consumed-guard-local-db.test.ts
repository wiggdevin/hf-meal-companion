import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acceptStew, dayOp, LOCAL_HTTP, logRpc, setupStack, teardownStack } from "./_db";

// Independent C5 verification: guarded sync feed, forged history rejection, and cross-user isolation.
type Mark = { eaten_at: string | null; changed_at: string; history_epoch?: string; consumed?: unknown };
type Feed = { seq: number; entity: string; entity_key: string; current: { eaten_slots?: Record<string, Mark> } | null };

describe.skipIf(!LOCAL_HTTP)("recipe consumed history guard on a local test stack", () => {
  let s: Awaited<ReturnType<typeof setupStack>>;
  beforeAll(async () => { s = await setupStack("consumed-guard", "2099-09-01", true); });
  afterAll(async () => { if (s) await teardownStack(s); });
  const log = async (d: string) => {
    const r = await logRpc(s.aClient, d, await acceptStew(s.admin, s.aClient, s.a.id, d));
    expect(r.error).toBeNull(); return r.data.row as { rev: number; eaten_slots: Record<string, Mark> };
  };
  const feed = async (since: number) => {
    const r = await s.aClient.rpc("sync_changes", { p_user_id: s.a.id, p_since: since, p_limit: 500 });
    expect(r.error).toBeNull(); return r.data as Feed[];
  };
  const sync = (c: typeof s.aClient, d: string, rev: number | null, p: Record<string, unknown>, k = "update") =>
    c.rpc("apply_sync_op", { p_user_id: s.a.id, p_op: dayOp(d, rev, p, k) });

  it("sends guarded row on sync feed and rejects forged consumed/epoch writes", async () => {
    const r1 = await log("2099-09-02"); const m1 = r1.eaten_slots["meal-3"];
    const since = Math.max(0, ...(await feed(0)).map((x) => x.seq));
    const stale = await sync(s.aClient, "2099-09-02", r1.rev,
      { eaten_slots: { "meal-3": { eaten_at: null, changed_at: "2999-01-01T00:00:00Z" } } });
    expect([stale.error, stale.data.status]).toEqual([null, "applied"]);
    const rows = (await feed(since)).filter((x) => x.entity_key === "2099-09-02");
    expect([rows.length, rows[0].current?.eaten_slots?.["meal-3"]]).toEqual([1, m1]);

    const r2 = await log("2099-09-03"); const m2 = r2.eaten_slots["meal-3"];
    const badEp = { eaten_at: m2.eaten_at, changed_at: m2.changed_at, history_epoch: crypto.randomUUID() };
    for (const f of [{ ...m2, history_epoch: crypto.randomUUID() }, badEp, m2]) {
      expect((await sync(s.aClient, "2099-09-03", r2.rev,
        { eaten_slots: { ...r2.eaten_slots, "meal-2": f } })).error?.code).toBe("22023");
    }
    const day = await s.aClient.from("plan_days").select("eaten_slots,rev").eq("local_date", "2099-09-03").single();
    expect([day.data?.rev, day.data?.eaten_slots]).toEqual([r2.rev, r2.eaten_slots]);
    expect((await sync(s.aClient, "2099-09-04", 0, { eaten_slots: { "meal-1": badEp } }, "create")).error?.code).toBe("22023");
    expect((await s.admin.from("plan_days").select("local_date").eq("user_id", s.a.id)
      .eq("local_date", "2099-09-04")).data).toEqual([]);
  });

  it("restores erased marks and isolates history from another account", async () => {
    const m1 = (await log("2099-09-05")).eaten_slots["meal-3"];
    const own = await s.aClient.from("plan_days").update({ eaten_slots: {} })
      .eq("user_id", s.a.id).eq("local_date", "2099-09-05").select("eaten_slots").single();
    expect([own.error, own.data?.eaten_slots?.["meal-3"]]).toEqual([null, m1]);
    const svc = await s.admin.from("plan_days").update({ eaten_slots: {
      "meal-3": { eaten_at: null, changed_at: "2999-01-01T00:00:00Z", history_epoch: m1.history_epoch } } })
      .eq("user_id", s.a.id).eq("local_date", "2099-09-05").select("eaten_slots").single();
    expect([svc.error, svc.data?.eaten_slots?.["meal-3"]]).toEqual([null, m1]);

    const r2 = await log("2099-09-06"); const m2 = r2.eaten_slots["meal-3"];
    expect((await s.other.from("recipe_consumed_slot_state").select("*")).data ?? []).toEqual([]);
    expect((await s.aClient.from("recipe_consumed_slot_state").select("*")).data ?? []).toEqual([]);
    expect((await s.other.rpc("recipe_undo_consumed", { p_request_id: crypto.randomUUID(),
      p_local_date: "2099-09-06", p_slot_id: "meal-3", p_expected_changed_at: m2.changed_at })).error?.code).toBe("40001");
    expect((await sync(s.other, "2099-09-06", r2.rev, { eaten_slots: {} })).error).not.toBeNull();
    expect((await s.other.rpc("sync_changes", { p_user_id: s.a.id, p_since: 0, p_limit: 10 })).data ?? []).toEqual([]);
    const day = await s.admin.from("plan_days").select("eaten_slots,rev").eq("user_id", s.a.id)
      .eq("local_date", "2099-09-06").single();
    expect([day.data?.rev, day.data?.eaten_slots?.["meal-3"]]).toEqual([r2.rev, m2]);
  });
});
