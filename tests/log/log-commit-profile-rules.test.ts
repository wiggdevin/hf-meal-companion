/** applyLogEntry policy & partial-recipe checks: profile hard rules, unavailable evidence/prefs, partial recipes (#21). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadSuggestionEvidenceMock } = vi.hoisted(() => ({ loadSuggestionEvidenceMock: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...await orig<typeof import("@/lib/coach/suggest-policy")>(), loadSuggestionEvidence: loadSuggestionEvidenceMock,
}));
vi.mock("@/lib/server/log-duplicates", () => ({ recordFingerprint: vi.fn() }));
vi.mock("@/lib/server/day-totals", () => ({
  dayTotals: vi.fn(async () => ({ local_date: "2026-09-20", nutrients: [], micro_coverage_pct: 0 })),
}));
const { applyLogEntry } = await import("@/lib/server/log");

type Row = Record<string, unknown>;
const ENTRY = "00000000-0000-4000-8000-000000000001", ITEM = "00000000-0000-4000-8000-000000000002";
const REF = "00000000-0000-4000-8000-000000000003", RECIPE = "00000000-0000-4000-8000-000000000004";
const req = (rev?: number) => ({
  entry_id: ENTRY, eaten_at: "2026-09-20T12:00:00.000Z", tz: "UTC", local_date: "2026-09-20", slot: "meal-2", method: "search",
  items: [{ id: ITEM, seq: 0, food_ref_id: REF, qty: 1, unit: "g", grams: 100, ...(rev ? { food_revision_id: rev } : {}) }],
});
const makeClient = (rows: Record<string, Row[]>, o: {
  settings?: () => { data: unknown; error: unknown }; fail?: (t: string, c: string) => boolean; first?: boolean;
} = {}) => {
  const rpc = vi.fn(async (n: string) => n === "apply_sync_op"
    ? { data: { status: "applied", rev: 1 }, error: null } : { data: null, error: null });
  const from = vi.fn((t: string) => {
    let cols = "";
    const ch: Record<string, unknown> = {};
    return Object.assign(ch, {
      select: (c = "") => ((cols = c), ch), eq: () => ch, in: () => ch, is: () => ch, order: () => ch, range: () => ch, limit: () => ch,
      maybeSingle: async () => t === "constraint_profiles" ? { data: null, error: null }
        : t === "user_settings" ? (o.settings?.() ?? { data: null, error: null })
          : { data: o.first ? (rows[t] ?? [])[0] ?? null : null, error: null },
      then: (res: (v: unknown) => unknown) => Promise.resolve(o.fail?.(t, cols)
        ? { data: null, error: { message: "down" } } : { data: rows[t] ?? [], error: null }).then(res),
    });
  });
  return { client: { from, rpc } as never, rpc };
};
const catRows = (extra: Record<string, Row[]> = {}, allergenTags: string[] = []): Record<string, Row[]> => ({
  food_refs: [{ id: REF }], catalog_ingredients: [{ food_revision_id: 467, allergen_tags: allergenTags }],
  catalog_food_revisions: [{ id: 467, is_active: true }], user_food_prefs: [], media_objects: [],
  log_items: [{ id: ITEM, entry_id: ENTRY, seq: 0, food_ref_id: REF, qty: 1, unit: "g", grams: 100,
    portion_id: null, food_revision_id: 467, was_edited: false, confidence: null, snapshot: {} }], ...extra,
});
const ev = (foodName: string, facets: Record<string, unknown>) => ({
  status: "ready", preferenceFlags: [], byIdentity: { [`ref:${REF}`]: { allergenTags: [], policyCategories: [],
    noCook: null, onEatsList: false, onAvoidList: false, role: null, foodName, facets } },
});
const PORK = { pork: { p: 0.99, rubricVersion: 1, judgedAt: "2026-09-20T00:00:00.000Z" } };
const UNAVAIL = { status: "unavailable", preferenceFlags: [], byIdentity: {} };

beforeEach(() => loadSuggestionEvidenceMock.mockReset().mockResolvedValue(UNAVAIL));

describe("applyLogEntry policy & partial-recipe checks", () => {
  it("enforces confirmed profile hard rules, marks missing evidence unverified, allows unconfirmed", async () => {
    const run = (confirmation: string, e: ReturnType<typeof ev>) => {
      loadSuggestionEvidenceMock.mockResolvedValue(e);
      return applyLogEntry(makeClient(catRows({ constraint_profiles: [], user_dietary_profiles: [{
        user_id: "user-1", profile_id: "halal", source: "user_stated", confirmed_at: "2026-09-19T00:00:00.000Z",
        rules: [{ id: "halal:pork", profileId: "halal", facet: "pork", strength: "never", hardBasis: "religious",
          evidenceStrength: "user_rule", confirmation, expiresAt: null }], options: {}, notes: null,
      }] }), { first: true }).client, "user-1", req(467));
    };
    expect(await run("confirmed", ev("Pork chop", PORK)))
      .toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: "blocked:rule:pork" }] });
    expect(loadSuggestionEvidenceMock).toHaveBeenCalledWith("user-1", expect.any(Array),
      expect.objectContaining({ facets: expect.arrayContaining(["pork"]) }));
    expect(await run("confirmed", ev("Mystery casserole", {})))
      .toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: "unverified:profile_rule:pork" }] });
    const unconfirmed = await run("unconfirmed", ev("Pork chop", PORK));
    expect([unconfirmed, (unconfirmed as { flagged?: unknown }).flagged]).toEqual([expect.objectContaining({ status: "ok" }), undefined]);
  });

  it("marks normalized base prefs when facets unavailable and fails safe on settings errors or non-array flags", async () => {
    const db = (fail = false, flags: unknown = ["no_soy"]) => makeClient(catRows({}, ["soy"]), {
      settings: () => fail ? { data: null, error: { message: "boom" } } : { data: { diet_prefs: { flags } }, error: null },
    }).client;
    expect(await applyLogEntry(db(), "user-1", req(467)))
      .toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: "blocked:allergen:soy" }] });
    expect(await applyLogEntry(db(true), "user-1", req(467))).toMatchObject({ status: "ok", flagged: [
      { path: "items.0", message: "unverified:food_rules:Your food rules could not be checked." },
      { path: "items.0", message: "unverified:profile_rules:Your account's food rules could not be checked." },
    ] });
    expect(JSON.stringify(await applyLogEntry(db(false, "halal"), "user-1", req(467) as never))).toContain("unverified:food_rules");
  });

  it.each<[string, unknown, boolean]>([
    ["an unknown name", { flags: ["no_soy", "not-a-real-flag"] }, true], ["a value that is no name", { flags: ["no_soy", 3] }, true],
    ["only an unknown name", { flags: ["not-a-real-flag"] }, false], ["no list", { flags: null }, false],
    ["text for the whole diet", "no_soy", false], ["a list for the whole diet", ["no_soy"], false],
  ])("logs the food, says that a rule was not checked and keeps the rules it can read, with %s stored", async (_kind, diet_prefs, blocks) => {
    const { client, rpc } = makeClient(catRows({}, ["soy"]), { settings: () => ({ data: { diet_prefs }, error: null }) });
    const out = await applyLogEntry(client, "user-1", req(467)) as { status: string; flagged?: { message: string }[] };
    const marks = (out.flagged ?? []).map((f) => f.message);
    expect(out.status).toBe("ok");
    expect(rpc).toHaveBeenCalledWith("apply_sync_op", expect.anything());
    expect(marks).toContain("unverified:food_rules:Your food rules could not be checked.");
    expect(marks.includes("blocked:allergen:soy")).toBe(blocks);
  });

  it("marks partly measured saved recipes, prefers recorded flags, and handles read failures", async () => {
    const rdb = (coverage: number, fail: boolean | string = false, recorded: boolean | null = null) => {
      const target = fail === true ? "recipes" : fail || null;
      return makeClient({
        food_refs: [{ id: REF, user_food_id: RECIPE }], user_food_prefs: [], media_objects: [],
        recipes: [{ id: RECIPE, rev: 1, recipe_revisions: [{ rev: 1, nutrients_per_serving: { energy_kcal: 50, coverage } }] }],
        log_items: [{ id: ITEM, entry_id: ENTRY, seq: 0, food_ref_id: REF, qty: 1, unit: "g", grams: 100, portion_id: null,
          food_revision_id: null, was_edited: false, confidence: null,
          snapshot: { energy_kcal: { amount: 50, unit: "kcal" } }, nutrition_partial: recorded }],
      }, { fail: (t, c) => t === target && (t !== "food_refs" || c.includes("user_foods(kind)")) });
    };
    const { client: c1, rpc } = rdb(0.5);
    expect(await applyLogEntry(c1, "user-1", req())).toMatchObject({ status: "ok", partial_nutrition: [
      { path: "items.0", item_id: ITEM, seq: 0, food_ref_id: REF, coverage: 0.5, source: "derived" }] });
    expect(rpc).toHaveBeenCalledWith("apply_sync_op", expect.anything());
    expect(await applyLogEntry(rdb(1).client, "user-1", req())).not.toHaveProperty("partial_nutrition");
    expect(await applyLogEntry(rdb(1, true, true).client, "user-1", req()))
      .toMatchObject({ status: "ok", partial_nutrition: [{ item_id: ITEM, source: "recorded" }] });
    expect(await applyLogEntry(rdb(0.5, false, false).client, "user-1", req())).not.toHaveProperty("partial_nutrition");
    const noRefs = await applyLogEntry(rdb(0.5, "food_refs").client, "user-1", req());
    expect(noRefs).toMatchObject({ status: "ok", nutrition_unchecked: true });
    expect(noRefs).not.toHaveProperty("partial_nutrition");
    expect(await applyLogEntry(rdb(0.5, true).client, "user-1", req()))
      .toMatchObject({ status: "ok", partial_nutrition: [{ item_id: ITEM, coverage: null, source: "unchecked" }] });
  });
});
