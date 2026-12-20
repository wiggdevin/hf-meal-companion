import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acceptStew, LOCAL_HTTP, logRpc, setupStack, teardownStack } from "./_db";

// W085: logged recipe revisions stay immutable and concurrent logs leave exactly one history entry.
type Mark = { eaten_at: string | null; changed_at: string; history_epoch?: string; consumed?: { baseMealId: string } };
describe.skipIf(!LOCAL_HTTP)("recipe consumed history on a local test stack", () => {
  let s: Awaited<ReturnType<typeof setupStack>>;
  beforeAll(async () => { s = await setupStack("consumed-history", "2099-10-01"); });
  afterAll(async () => { if (s) await teardownStack(s); });
  const accept = (d: string) => acceptStew(s.admin, s.aClient, s.a.id, d);
  const count = async (selId: string) => {
    const r = await s.admin.from("recipe_consumed_requests").select("request_id")
      .eq("user_id", s.a.id).eq("selection_id", selId);
    expect(r.error).toBeNull(); return r.data!.length;
  };
  const slotDay = (d: string) =>
    s.admin.from("plan_days").select("eaten_slots,rev").eq("user_id", s.a.id).eq("local_date", d).single();

  it("protects logged revisions and serializes concurrent different/same request logs", async () => {
    const logged = await logRpc(s.aClient, "2099-10-02", await accept("2099-10-02"));
    expect(logged.error).toBeNull();
    const before = (logged.data.row.eaten_slots as Record<string, Mark>)["meal-3"];
    expect(before.consumed?.baseMealId).toMatch(/^recipe:/);
    const revId = before.consumed!.baseMealId.slice("recipe:".length);
    expect((await s.admin.from("recipe_catalog_revisions")
      .update({ name: "Renamed after it was eaten" }).eq("id", revId)).error?.code).toBe("23514");
    expect((await s.admin.from("recipe_catalog_items").delete().eq("recipe_revision_id", revId)).error?.code).toBe("23514");
    const d1 = await slotDay("2099-10-02");
    expect([d1.data?.eaten_slots?.["meal-3"], d1.data?.rev]).toEqual([before, logged.data.row.rev]);

    const sel2 = await accept("2099-10-03");
    const out = await Promise.all([logRpc(s.aClient, "2099-10-03", sel2), logRpc(s.other, "2099-10-03", sel2)]);
    expect([out.filter((r) => !r.error).length, out.find((r) => r.error)!.error!.code, await count(sel2.id)])
      .toEqual([1, "40001", 1]);
    expect((await slotDay("2099-10-03")).data?.eaten_slots?.["meal-3"])
      .toEqual(out.find((r) => !r.error)!.data.row.eaten_slots["meal-3"]);

    const sel3 = await accept("2099-10-04"); const reqId = crypto.randomUUID();
    const raced = await Promise.all([logRpc(s.aClient, "2099-10-04", sel3, reqId),
      logRpc(s.other, "2099-10-04", sel3, reqId)]);
    const ep = raced[0].data.row.eaten_slots["meal-3"].history_epoch;
    expect([raced.every((r) => !r.error), raced.map((r) => r.data.replayed).sort(),
      raced[1].data.row.eaten_slots["meal-3"].history_epoch, await count(sel3.id)]).toEqual([true, [false, true], ep, 1]);
    const retry = await logRpc(s.other, "2099-10-04", sel3, reqId);
    expect([retry.error, retry.data.replayed, retry.data.row.eaten_slots["meal-3"].history_epoch]).toEqual([null, true, ep]);
  });
});
