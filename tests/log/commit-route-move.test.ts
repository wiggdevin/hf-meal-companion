/** T9 §2 guard: pins POST /api/log/commit snapshots for normal and label-food entries. [needs branch] */
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { NUTRIENT_CODES } from "@/lib/nutrients/codes";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/server/log-label-food";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, type Fixture } from "./fixtures";

vi.mock("server-only", () => ({}));
const { POST } = await import("../../app/api/log/commit/route");
const run = HAS_BRANCH ? describe : describe.skip;
// Distinct dates per test (isolated from daily-totals.test.ts's 2026-09-19) because totals cover a full user-day.
const NORMAL_DATE = "2026-10-21", LABEL_DATE = "2026-10-22", LABEL_NAME = "T9 commit-route-move guard pouch";
const LABEL_PER_100G: Record<string, number | null> = {
  ...Object.fromEntries(NUTRIENT_CODES.map((c) => [c, null])), energy_kcal: 60, protein: 0.4,
};
const post = (body: unknown, cookie: string) => new Request("https://app.test/api/log/commit", {
  method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", cookie, ...accountHeaderFromCookie(cookie) },
});
const stable = (out: Record<string, unknown>) => ({
  ...out, entry_id: "<entry>", ...("user_food_id" in out ? { user_food_id: "<minted>" } : {}),
  items: (out.items as { id: string; snapshot: Record<string, { revision_id?: number }> }[]).map((i) => ({
    ...i, id: "<item>", ...("entry_id" in i ? { entry_id: "<entry>" } : {}),
    ...("food_ref_id" in i ? { food_ref_id: "<ref>" } : {}),
    snapshot: Object.fromEntries(Object.entries(i.snapshot).map(([c, v]) =>
      [c, "revision_id" in v ? { ...v, revision_id: "<revision>" } : v])),
  })),
});

run("POST /api/log/commit — the shapes T9 §2 must not change", () => {
  let cookie = "", pork: Fixture, admin: SupabaseClient, userId = "";
  const id = () => crypto.randomUUID();
  const clear = async () => {
    await dropCatalogFoods(admin, "t9-move-");
    const foods = await admin.from("user_foods").select("id").eq("name", LABEL_NAME);
    if (foods.error) throw foods.error;
    const fIds = (foods.data ?? []).map((f) => (f as { id: string }).id);
    if (fIds.length) {
      const refs = await admin.from("food_refs").select("id").in("user_food_id", fIds);
      if (refs.error) throw refs.error;
      const rIds = (refs.data ?? []).map((r) => (r as { id: string }).id);
      if (rIds.length) {
        for (const [t, c] of [["log_items", "food_ref_id"], ["food_refs", "id"]] as const) {
          const { error } = await admin.from(t).delete().in(c, rIds);
          if (error) throw error;
        }
      }
      const { error } = await admin.from("user_foods").delete().in("id", fIds);
      if (error) throw error;
    }
    const { error } = await admin.from("log_entries").delete().eq("user_id", userId).in("local_date", [NORMAL_DATE, LABEL_DATE]);
    if (error) throw error;
  };
  const count = async (d: string) => {
    const { count: n, error } = await admin.from("log_entries").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("local_date", d);
    if (error) throw error;
    return n ?? 0;
  };

  beforeAll(async () => {
    pointRequestClientAtBranch();
    const u = await createTestUsers();
    admin = u.admin; userId = u.a.userId;
    await clear();
    pork = await seedCatalogFood(admin, userId, { sourceId: "t9-move-1", description: "Pork loin, roasted",
      per100g: { energy_kcal: 201, protein: 27.3, fat_total: 9.4, carbohydrate: 0, fiber_total: 0, iron: 0.9 } });
    cookie = await sessionCookieFor(u.a.client);
  });
  afterAll(clear);
  beforeEach(() => resetRateLimits());

  it("commits a normal entry", async () => {
    const res = await POST(post({ entry_id: id(), eaten_at: `${NORMAL_DATE}T18:00:00.000Z`, tz: "UTC",
      local_date: NORMAL_DATE, slot: "meal-2", method: "search",
      items: [{ id: id(), seq: 0, food_ref_id: pork.foodRefId, qty: 1, unit: "g", grams: 120 }] }, cookie));
    expect([res.status, await count(NORMAL_DATE)]).toEqual([200, 1]);
    expect(stable(await res.json())).toMatchSnapshot();
  });

  it("commits a label-food entry and swaps the placeholder ref", async () => {
    const res = await POST(post({ entry_id: id(), eaten_at: `${LABEL_DATE}T20:00:00.000Z`, tz: "UTC",
      local_date: LABEL_DATE, slot: "meal-3", method: "label", draft_id: id(), save_label_as_food: true,
      items: [{ id: id(), seq: 0, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 1, unit: "whole", grams: 90 }],
      label_food: { name: LABEL_NAME, brand: "Serenity", per100g: LABEL_PER_100G, ingredientsText: "pear", allergenTags: [] } }, cookie));
    expect([res.status, await count(LABEL_DATE)]).toEqual([200, 1]);
    expect(stable(await res.json())).toMatchSnapshot();
  });
});
