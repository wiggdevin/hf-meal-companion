/** Acceptance 9/10 and CSV-injection guard on a real food name. [needs branch] */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "@/lib/store";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor, uuid } from "../log/fixtures";
import { csvLines, expectJson, exportReq } from "./_helpers";

vi.mock("server-only", () => ({}));
const { GET } = await import("../../app/api/export/route");
const { applyLogEntry } = await import("@/lib/server/log");
const { writeDerivedTargets } = await import("@/lib/server/targets");
const run = HAS_BRANCH ? describe : describe.skip, DATE = "2026-09-21", DATE2 = "2026-09-15";
const MEAL_HDR = "local_date,eaten_at,tz,slot,entry_id,item_seq,food_name,brand,source,source_version,"
  + "food_revision_id,qty,unit,grams,energy_kcal,energy_kcal_source,protein_g,carbohydrate_g,fat_g,fiber_g,note,nutrition_partial";
const PROG_HDR = "local_date,day_type,target_revision,kcal_target,energy_kcal,energy_kcal_source,"
  + "protein_g,carbohydrate_g,fat_g,fiber_g,micro_coverage_pct,items_logged,partial_recipe_items";
run("GET /api/export streaming kinds", () => {
  let cookie = "", admin: SupabaseClient, target: { revision: number; trainingKcal: number };
  beforeAll(async () => {
    pointRequestClientAtBranch();
    const { a, admin: adm } = await createTestUsers();
    admin = adm;
    const chicken = await seedCatalogFood(admin, a.userId, { sourceId: "export-1", description: "Chicken thigh, roasted",
      brand: "Store brand", per100g: { energy_kcal: 179, protein: 23.1, carbohydrate: 0, fat_total: 9.3, fiber_total: 0 } });
    const seeded = await writeDerivedTargets(a.client, a.userId, { settings: { ...defaultSettings(), sex: "female",
      birthYear: 1996, heightCm: 165, weightKg: 60, activityLevel: "moderate", goal: "recomp" },
    latestWeighInKg: null, today: "2026-09-01", trainingWeekdays: [1, 3, 4, 5] });
    target = { revision: seeded.revision, trainingKcal: seeded.training.kcal };
    const formula = await seedCatalogFood(admin, a.userId, { sourceId: "export-2", description: "=SUM(A1) salad mix",
      per100g: { energy_kcal: 20, protein: 1.5, fiber_total: 1.8 } });
    await applyLogEntry(a.client, a.userId, { entry_id: uuid(501), eaten_at: `${DATE}T18:00:00.000Z`, tz: "UTC",
      local_date: DATE, slot: "meal-2", method: "search", note: "after the gym",
      items: [{ id: uuid(511), seq: 1, food_ref_id: chicken.foodRefId, qty: 1, unit: "g", grams: 140 },
        { id: uuid(512), seq: 2, food_ref_id: formula.foodRefId, qty: 1, unit: "g", grams: 80 }] });
    await applyLogEntry(a.client, a.userId, { entry_id: uuid(502), eaten_at: `${DATE2}T18:00:00.000Z`, tz: "UTC",
      local_date: DATE2, slot: "meal-1", method: "search", // unused date keeps page 1 deterministic
      items: [{ id: uuid(513), seq: 1, food_ref_id: chicken.foodRefId, qty: 1, unit: "g", grams: 100 }] });
    cookie = await sessionCookieFor(a.client);
  });
  afterAll(async () => { await dropCatalogFoods(admin, "export-"); });
  beforeEach(resetRateLimits);
  it("returns CSV rows per logged item and progress day with formula prefixing", async () => {
    const res = await GET(exportReq(`kind=meals&format=csv&from=${DATE}&to=${DATE}`, cookie));
    expect([res.status, res.headers.get("content-type"), res.headers.get("content-disposition")])
      .toEqual([200, "text/csv; charset=utf-8", `attachment; filename="meal-companion-meals-${DATE}-${DATE}.csv"`]);
    const lines = await csvLines(res);
    expect([lines[0], lines.length]).toEqual([MEAL_HDR, 3]);
    expect(lines[1]).toContain(",fdc_branded,test-1,");
    expect(lines[1]).toContain(",140,250.6,reported,32.34,0,13.02,0,");
    expect(lines.join("\r\n")).toContain(",'=SUM(A1) salad mix,");
    const prog = await csvLines(await GET(exportReq(`kind=progress&format=csv&from=${DATE}&to=${DATE}`, cookie)));
    expect([prog[0], prog.length, prog[1].endsWith(",2,0")]).toEqual([PROG_HDR, 2, true]);
    expect(prog[1]).toMatch(new RegExp(String.raw`^${DATE},training-10,${target.revision},${target.trainingKcal},`));
  });
  it("returns json with cursor, pages cleanly, serves kind=weight separately, and rejects bad requests", async () => {
    const out = await expectJson(await GET(exportReq(`kind=meals&format=json&from=${DATE}&to=${DATE}`, cookie)), 200);
    expect([out.rows, out.next_cursor, out.notices]).toEqual([expect.any(Array), null, []]);
    expect(out.rows).toHaveLength(2);
    const base = `kind=meals&format=json&from=${DATE2}&to=${DATE}&limit=1`;
    const first = await (await GET(exportReq(base, cookie))).json();
    const second = await (await GET(exportReq(`${base}&cursor=${first.next_cursor}`, cookie))).json();
    expect(first.rows).toHaveLength(1);
    expect(second.rows[0]?.entry_id).not.toBe(first.rows[0].entry_id);
    expect((await GET(exportReq("kind=meals"))).status).toBe(401);
    expect(await expectJson(await GET(exportReq("kind=weight&format=json", cookie)), 200))
      .toMatchObject({ rows: [], next_page: null });
    const row = ((await (await GET(exportReq(`kind=progress&format=json&from=${DATE}&to=${DATE}`, cookie))).json())
      .rows as Record<string, unknown>[])[0];
    expect(row).not.toHaveProperty("value");
    expect(row).toHaveProperty("energy_kcal");
  });
  it.each([["kind=nonsense&format=json", 400], ["kind=meals&format=xml", 400],
    ["kind=meals&format=json&from=17-09-2026", 422], ["kind=meals&format=json&cursor=zzz", 422],
    ["kind=meals&format=json&limit=9000", 422]])("rejects %s with %d", async (q, status) => {
    expect((await GET(exportReq(q, cookie))).status).toBe(status);
  });
});
