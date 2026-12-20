/** Acceptance 11: user B gets zero rows or 4xx across Phase 2 log surfaces. [needs branch] */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyLogEntry } from "@/lib/server/log";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, uuid, type Fixture } from "./fixtures";

vi.mock("server-only", () => ({}));
const { POST } = await import("../../app/api/log/commit/route");
const run = HAS_BRANCH ? describe : describe.skip, DATE = "2026-09-20";

run("cross-user denial on the Phase 2 surfaces", () => {
  let bClient: SupabaseClient, bCookie = "", aUserId = "", chicken: Fixture, admin: SupabaseClient;
  beforeAll(async () => {
    pointRequestClientAtBranch();
    const { a, b, admin: adm } = await createTestUsers();
    admin = adm; aUserId = a.userId; bClient = b.client;
    chicken = await seedCatalogFood(admin, a.userId, { sourceId: "xuser-1",
      description: "Chicken thigh, roasted", per100g: { protein: 23.1, energy_kcal: 179 } });
    await applyLogEntry(a.client, a.userId, { entry_id: uuid(401), eaten_at: `${DATE}T19:00:00.000Z`, tz: "UTC",
      local_date: DATE, slot: "meal-2", method: "search",
      items: [{ id: uuid(411), seq: 1, food_ref_id: chicken.foodRefId, qty: 1, unit: "g", grams: 140 }] });
    bCookie = await sessionCookieFor(b.client);
  });
  afterAll(async () => { await dropCatalogFoods(admin, "xuser-"); });

  it("denies user B reads and cross-user writes", async () => {
    expect(await bClient.from("daily_totals").select("*").eq("local_date", DATE)).toMatchObject({ data: [], error: null });
    expect((await bClient.rpc("get_daily_totals", { p_user_id: aUserId, p_local_date: DATE })).error).not.toBeNull();
    expect((await bClient.from("log_items").select("id").eq("entry_id", uuid(401))).data).toEqual([]);
    const res = await POST(new Request("https://app.test/api/log/commit", {
      method: "POST", headers: { "content-type": "application/json", cookie: bCookie, ...accountHeaderFromCookie(bCookie) },
      body: JSON.stringify({ entry_id: uuid(401), base_rev: 1, eaten_at: `${DATE}T19:00:00.000Z`, tz: "UTC",
        local_date: DATE, slot: "meal-2", method: "search",
        items: [{ id: uuid(411), seq: 1, food_ref_id: chicken.foodRefId, qty: 1, unit: "g", grams: 999 }] }),
    }));
    expect([res.status, (await bClient.from("log_items").select("grams").eq("entry_id", uuid(401))).data]).toEqual([410, []]);
  });
});
