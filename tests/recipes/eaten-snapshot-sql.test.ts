import { describe, expect, it } from "vitest";
import { adminClient, runSql, userClient } from "@/tests/helpers/supabase";
import { CONSUMED, dayOp, LOCAL_DB, LOCAL_HTTP, mkUser } from "./_db";

const valid = (v: unknown) =>
  runSql(`select public.plan_day_eaten_slots_valid('${JSON.stringify(v).replaceAll("'", "''")}'::jsonb)`) === "t";

describe.skipIf(!LOCAL_DB)("applied eaten snapshot SQL validator on a local test database", () => {
  it("accepts legacy marks/snapshots and rejects incomplete, forged, unbounded, or tombstoned data", () => {
    const mark = { eaten_at: "2026-09-15T12:00:00Z", changed_at: "2026-09-15T12:00:00Z" };
    const comp = CONSUMED.components[0];
    expect([valid({ "meal-3": { eaten_at: null, changed_at: "2026-09-15T13:00:00Z" } }),
      valid({ "meal-3": { ...mark, consumed: CONSUMED } }),
      valid({ "meal-3": { eaten_at: null, changed_at: "2026-09-15T13:00:00Z",
        history_epoch: "11111111-1111-4111-8111-111111111111" } })]).toEqual([true, true, true]);
    for (const bad of [
      { "meal-3": { ...mark, consumed: { ...CONSUMED, components: [{ ...comp, macros: { kcal: 83.2 } }] } } },
      { "meal-3": { ...mark, consumed: { ...CONSUMED, components: [{ ...comp,
        macros: { kcal: 83.2, protein: 5.5, carbs: 9, sodium: 2 } }] } } },
      { "meal-3": { ...mark, consumed: { ...CONSUMED, added: "forged" } } },
      { "meal-3": { ...mark, consumed: { ...CONSUMED, components: [{ ...comp, qty: 21 }] } } },
      { "meal-3": { ...mark, consumed: { ...CONSUMED, components: [{ ...comp, unit: null }] } } },
      { "meal-3": { ...mark, consumed: { ...CONSUMED, components: [{ ...comp, role: null }] } } },
      { "meal-3": { ...mark, eaten_at: null, consumed: CONSUMED } },
      { "meal-3": { ...mark, history_epoch: "not-a-uuid" } }, null,
    ]) expect(valid(bad)).toBe(false);
    expect(runSql("select public.recipe_consumed_snapshot_valid(null::jsonb)")).toBe("f");
  });

  it.skipIf(!LOCAL_HTTP)("keeps legacy ticks writable but requires the online RPC for consumed history", async () => {
    expect(runSql("select has_function_privilege('anon','public.recipe_consumed_snapshot_valid(jsonb)','execute') || ',' || "
      + "has_function_privilege('authenticated','public.recipe_consumed_snapshot_valid(jsonb)','execute') || ',' || "
      + "has_function_privilege('service_role','public.recipe_consumed_snapshot_valid(jsonb)','execute')"))
      .toBe("false,true,true");
    const admin = adminClient(); const user = await mkUser(admin, "consumed");
    try {
      const client = await userClient(user);
      const mark = { "meal-3": { eaten_at: "2026-09-15T12:00:00Z", changed_at: "2026-09-15T12:00:00Z", consumed: CONSUMED } };
      expect((await client.from("plan_days").insert({ user_id: user.id, local_date: "2099-04-21", eaten_slots: mark }))
        .error?.code).toBe("22023");
      expect((await client.rpc("apply_sync_op", { p_user_id: user.id,
        p_op: dayOp("2099-04-22", null, { eaten_slots: mark }, "create") })).error?.code).toBe("22023");
      expect((await client.from("plan_days").insert({ user_id: user.id, local_date: "2099-04-23",
        eaten_slots: { "meal-3": { eaten_at: "2026-09-15T12:00:00Z", changed_at: "2026-09-15T12:00:00Z" } } })).error).toBeNull();
    } finally { expect((await admin.auth.admin.deleteUser(user.id)).error).toBeNull(); }
  });
});
