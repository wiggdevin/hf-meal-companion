import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allergenFinding } from "@/lib/policy/allergens";
import {
  fetchAllRows, findContradictions, finiteProbability, PAGE_SIZE, redactedFoodKey, userFoodInfoKey,
  type EvidenceRow, type FoodInfo,
} from "@/scripts/allergen-evidence-repair";
import { mockChain } from "./_route_helpers";

const mocks = vi.hoisted(() => ({ adminClient: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.adminClient() }));
const { assertWriteTarget, loadContradictions, main, projectRef } = await import("@/scripts/allergen-evidence-repair");
const PROD = "https://fivatgdpuenszxxnijpc.supabase.co"; const BRANCH = "https://abcdefghijklmnopqrst.supabase.co";
const UID = "11111111-1111-4111-8111-111111111111"; const AT = "2026-10-03T15:04:13.35+00:00";
const UKEY = `user_food:${UID}:1`;
const row = (p: Partial<EvidenceRow> = {}): EvidenceRow => ({
  food_key: "catalog_revision:1", allergen: "gluten", level: "listed", label_complete: false,
  source: "jev", user_id: null, updated_at: AT, ...p,
});
const info: FoodInfo = { foodName: "Rice, white, cooked", foodBrand: null, ingredientsText: null };
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("SUPABASE_URL", BRANCH); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("allergen-evidence-repair", () => {
  it("pages past PAGE_SIZE, handles short/error/endless pages, checks name+raw_text, and formats keys", async () => {
    const full = Array.from({ length: PAGE_SIZE }, (_, i) => i);
    const calls: { from: number; to: number }[] = [];
    expect(await fetchAllRows(async (from, to) => {
      calls.push({ from, to }); return { data: from === 0 ? full : [PAGE_SIZE, PAGE_SIZE + 1], error: null };
    })).toEqual([...full, PAGE_SIZE, PAGE_SIZE + 1]);
    expect(calls).toEqual([{ from: 0, to: PAGE_SIZE - 1 }, { from: PAGE_SIZE, to: 2 * PAGE_SIZE - 1 }]);
    expect(await fetchAllRows(async () => ({ data: [1, 2, 3], error: null }))).toEqual([1, 2, 3]);
    await expect(fetchAllRows(async () => ({ data: null, error: { message: "boom" } }))).rejects.toThrow("boom");
    await expect(fetchAllRows(async () => ({ data: full, error: null }))).rejects.toThrow(/exceeded .* pages/);

    const tables: Record<string, unknown[]> = {
      food_allergen_evidence: [row({ food_key: "catalog_revision:42" })],
      food_facets: [{ food_key: "catalog_revision:42", facet: "contains_gluten", p: 0.07 }],
      catalog_food_revisions: [{ id: 42, description: "Crunchy bites", brand: null,
        catalog_ingredients: [{ seq: 1, name: "Wheat flour", raw_text: "bleached flour", allergen_tags: null }] }],
    };
    expect(await loadContradictions({ from: (t: string) => mockChain({ data: tables[t] ?? [], error: null }) } as never))
      .toEqual([]);
    expect([redactedFoodKey(UKEY), redactedFoodKey("catalog_revision:1893"),
      userFoodInfoKey(UKEY), userFoodInfoKey(`user_food:${UID}:7`), userFoodInfoKey("catalog_revision:1893")])
      .toEqual(["user_food:<redacted>", "catalog_revision:1893", `user_food:${UID}`, `user_food:${UID}`, null]);
  });

  it("flags low-confidence jev rows without leaking user names and skips protected/invalid rows", () => {
    expect(findContradictions([row()], () => 0.07, () => info)).toEqual([
      { foodKey: "catalog_revision:1", allergen: "gluten", maxP: 0.07, foodName: info.foodName, userId: null, updatedAt: AT },
    ]);
    for (const [user_id, foodName] of [[UID, "Some other food"], [null, null]] as const) {
      expect(findContradictions([row({ food_key: UKEY, user_id })], () => 0.07, () => ({ foodName, ingredientsText: null })))
        .toEqual([{ foodKey: UKEY, allergen: "gluten", maxP: 0.07, foodName: null, userId: user_id, updatedAt: AT }]);
    }
    const skips: [Partial<EvidenceRow>, number | null, FoodInfo | undefined][] = [
      [{}, 0.96, info], [{ source: "ingredients" }, 0.07, info], [{ source: "label" }, 0.07, info],
      [{ source: "legacy" }, 0.07, info], [{ level: "not_listed" }, 0.07, info], [{ level: "no_evidence" }, 0.07, info],
      [{}, null, info], [{}, 0.07, undefined], [{ allergen: "wheat" }, 0.07, info],
      [{}, 0.07, { foodName: "Rice", ingredientsText: "Wheat flour, rice" }],
      [{}, 0.07, { foodName: "Wheat and rice pilaf", ingredientsText: null }],
      [{}, 0.07, { foodName: "Mix", ingredientsText: null, tags: ["gluten"] }],
      [{}, 0.07, { foodName: "Mix", ingredientsText: null, tags: ["wheat"] }],
      [{}, 0.07, { foodName: "Bites", foodBrand: "Big Wheat Co", ingredientsText: null }],
      [{ food_key: UKEY }, 0.07, { foodName: "Wheat crackers", ingredientsText: null }],
      [{ food_key: UKEY }, 0.96, { foodName: null, ingredientsText: null }],
    ];
    for (const [over, p, f] of skips) expect(findContradictions([row(over)], () => p, () => f)).toEqual([]);
  });

  it("keeps post-repair unknowns checkable, parses probabilities, and guards CLI targets", async () => {
    expect(allergenFinding("gluten", { foodName: "Grandma's secret mix", ingredientsText: null }))
      .toMatchObject({ outcome: "unknown", checkable: true });
    expect(allergenFinding("gluten", { foodName: "Wheat pasta", ingredientsText: null }).outcome).toBe("present");
    expect([0, 0.07, 1, null, undefined, Number.NaN, "not a number"].map(finiteProbability))
      .toEqual([0, 0.07, 1, null, null, null, null]);
    for (const [url, exp] of [
      [PROD, "fivatgdpuenszxxnijpc"], ["https://example.com/?ref=fivatgdpuenszxxnijpc", null], ["not a url", null],
      [undefined, null], ["http://127.0.0.1:54321", "local"], ["http://[::1]:54321", "local"],
    ] as const) expect(projectRef(url)).toBe(exp);
    for (const [args, url, err] of [
      [["--fix", "--production"], PROD, null], [["--fix", "--production"], BRANCH, /is not production/],
      [["--production"], PROD, /only applies together with --fix/], [["--fix"], undefined, /cannot identify/],
      [["--fix"], "https://example.com", /cannot identify/], [[], PROD, null], [["--fix"], BRANCH, null],
      [["--fix"], "http://127.0.0.1:54321", null], [["--branch-check"], PROD, /--branch-check refuses production/],
      [["--branch-check"], "https://example.com/?x=fivatgdpuenszxxnijpc", null],
    ] as [string[], string | undefined, RegExp | null][]) {
      if (err) expect(() => assertWriteTarget(args, url)).toThrow(err);
      else expect(() => assertWriteTarget(args, url)).not.toThrow();
    }
    expect(((await import("@/scripts/allergen-evidence-repair")) as Record<string, unknown>).repairContradictions)
      .toBeUndefined();
    vi.stubEnv("SUPABASE_URL", PROD);
    await expect(main(["--fix"])).rejects.toThrow(/refuses production project .* without --production/);
    await expect(main(["--bogus"])).rejects.toThrow(/unknown argument/);
    vi.stubEnv("SUPABASE_URL", BRANCH);
    await expect(main(["--fix"])).rejects.toThrow(/retired by Phase 18 W2a/);
    await expect(main(["--branch-check"])).rejects.toThrow(/retired by Phase 18 W2a/);
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });
});
