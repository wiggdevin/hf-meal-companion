/**
 * Acceptance 1–4, 12: daily totals, gram edits, tombstones, privileged get_daily_totals, and
 * compute_item_snapshot parity against the TS mirror. [needs branch]
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { computeSnapshot, snapshotsEqual, type Snapshot } from "@/lib/nutrients/snapshot";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { dropCatalogFoods, seedCatalogFood, seedUserFood, uuid, type Fixture } from "./fixtures";

vi.mock("server-only", () => ({}));
const { applyLogEntry } = await import("@/lib/server/log");
const { dayTotals } = await import("@/lib/server/day-totals");
const run = HAS_BRANCH ? describe : describe.skip;
const DATE = "2026-09-19", MCP_DATE = "2026-09-22";
const SHAPES = Array.from({ length: 20 }, (_, i) => ({
  sourceId: `parity-${i}`, description: `Parity fixture ${i}`,
  per100g: {
    energy_kcal: 50 + i * 7.3, protein: 1.1 + i * 0.37, carbohydrate: i % 3 === 0 ? 0 : 4.55 + i,
    fat_total: 0.25 * i, fiber_total: i % 4 === 0 ? null : 1.2 + i * 0.11,
    iron: i % 5 === 0 ? null : 0.33 + i * 0.017, sodium: i * 13,
  },
}));
const USER_FOODS: { name: string; per100g: Record<string, number | null> }[] = [
  { name: "Her bone broth", per100g: { energy_kcal: 12, protein: 2.4, sodium: 330, iron: null } },
  { name: "Her rice porridge", per100g: { energy_kcal: 71.5, protein: 1.35, carbohydrate: 15.9 } },
  { name: "Her collagen scoop", per100g: { protein: 90, energy_kcal: 360, calcium: 0 } },
];
run("daily_totals, get_daily_totals & snapshot parity", () => {
  let client: SupabaseClient, admin: SupabaseClient, userId = "";
  let chicken: Fixture, spice: Fixture, mcpChicken: Fixture;
  const fixtures: Fixture[] = [];
  const entry = (d: string, id: number, itemId: number, ref: string, grams: number, baseRev?: number, extra = {}) => ({
    entry_id: uuid(id), base_rev: baseRev, eaten_at: `${d}T19:00:00.000Z`, tz: "UTC", local_date: d,
    slot: "meal-2", method: "search", items: [{ id: uuid(itemId), seq: 1, food_ref_id: ref, qty: 1, unit: "g", grams, ...extra }],
  });
  const nut = async (code: string) => (await dayTotals(client, userId, DATE)).nutrients.find((n) => n.code === code)!;

  beforeAll(async () => {
    const users = await createTestUsers();
    admin = users.admin; client = users.a.client; userId = users.a.userId;
    chicken = await seedCatalogFood(admin, userId, { sourceId: "totals-1", description: "Chicken thigh, roasted",
      per100g: { energy_kcal: 179, protein: 23.1, iron: 1.1, fiber_total: 0 } });
    spice = await seedCatalogFood(admin, userId, { sourceId: "totals-2", description: "Cumin, ground",
      per100g: { energy_kcal: 375, protein: 17.8, iron: null } });
    mcpChicken = await seedCatalogFood(admin, userId, { sourceId: "mcp-1", description: "Chicken thigh, roasted",
      per100g: { energy_kcal: 179, protein: 23.1, fiber_total: 0, iron: 1.1 } });
    for (const s of SHAPES) fixtures.push(await seedCatalogFood(admin, userId, s));
    for (const u of USER_FOODS) fixtures.push(await seedUserFood(admin, userId, u));
  }, 120_000);
  afterAll(async () => {
    for (const p of ["totals-", "mcp-", "parity-"]) await dropCatalogFoods(admin, p);
  }, 60_000);
  it("sums totals, tracks coverage, moves on gram edits, freezes note-only edits, drops tombstones", async () => {
    await applyLogEntry(client, userId, entry(DATE, 201, 211, chicken.foodRefId, 100));
    await applyLogEntry(client, userId, entry(DATE, 202, 212, spice.foodRefId, 5));
    expect(await nut("iron")).toMatchObject({ amount: 1.1, itemsWithValue: 1, itemsTotal: 2, coverage: 0.5 });
    expect((await nut("protein")).amount).toBe(23.99);
    expect(await nut("fiber_total")).toMatchObject({ amount: 0, itemsWithValue: 1, coverage: 0.5 });
    const p0 = (await nut("protein")).amount;
    expect((await applyLogEntry(client, userId, entry(DATE, 201, 211, chicken.foodRefId, 200, 1, { was_edited: true }))).status).toBe("ok");
    const p1 = (await nut("protein")).amount;
    expect(Math.round((p1 - p0) * 100) / 100).toBe(23.1);
    expect((await applyLogEntry(client, userId, { ...entry(DATE, 202, 212, spice.foodRefId, 5, 1), note: "a pinch" })).status).toBe("ok");
    expect((await nut("protein")).amount).toBe(p1);
    expect((await client.rpc("apply_sync_op", { p_user_id: userId, p_op: {
      op_id: uuid(301), entity: "log_entries", entity_id: uuid(202), kind: "delete",
      base_rev: 2, payload: {}, client_ts: new Date().toISOString() } })).error).toBeNull();
    expect((await nut("iron")).itemsTotal).toBe(1);
  });
  it("returns matching totals through get_daily_totals and [] for empty dates", async () => {
    await applyLogEntry(client, userId, entry(MCP_DATE, 601, 611, mcpChicken.foodRefId, 140));
    const { data, error } = await admin.rpc("get_daily_totals", { p_user_id: userId, p_local_date: MCP_DATE });
    expect(error).toBeNull();
    const byCode = Object.fromEntries((data as { nutrient_code: string; amount: number; coverage: number }[])
      .map((r) => [r.nutrient_code, r]));
    expect([byCode.protein.amount, byCode.energy_kcal.amount, byCode.fiber_total.amount, byCode.iron.coverage])
      .toEqual([32.34, 250.6, 0, 1]);
    expect((await admin.rpc("get_daily_totals", { p_user_id: userId, p_local_date: "2001-01-01" })).data).toEqual([]);
  });
  it("agrees with TS computeSnapshot at three gram weights and reports provenance", async () => {
    for (const f of fixtures) {
      for (const grams of [37, 140, 212.5]) {
        const { data, error } = await admin.rpc("compute_item_snapshot", { p_food_ref_id: f.foodRefId, p_grams: grams });
        expect(error).toBeNull();
        const ts = computeSnapshot(f.per100g as Record<NutrientCode, number | null>, grams,
          { source: f.source, source_version: f.versionLabel, revision_id: f.revisionId || null });
        expect(snapshotsEqual(data as Snapshot, ts, 1e-4), `${f.description} @ ${grams} g`).toBe(true);
      }
    }
    const f = fixtures[0];
    expect(((await admin.rpc("compute_item_snapshot", { p_food_ref_id: f.foodRefId, p_grams: 100 })).data as Snapshot).protein)
      .toMatchObject({ basis: "per_100g", source: f.source, source_version: f.versionLabel, revision_id: f.revisionId });
  }, 120_000);
});
