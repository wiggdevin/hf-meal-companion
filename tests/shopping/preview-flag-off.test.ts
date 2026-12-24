// Server previewShopping tests: price book off/on, kept selections (S1), schedule occasions (O4), ticked meals (E2E-3), days already gone.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frozenTick, tickMutationId } from "@/lib/plan/tick-freeze";
import { HttpError } from "@/lib/server/auth";
import { quoteKeyForLine } from "@/lib/shopping/pricing";
import { ingredient } from "../recipes/fixture";
import { bowlRecipe, eligible, fakeClient, oatsRecipe, previewDraft, type Row } from "./_s2_plan";

const FIXED_ID = "11111111-1111-4111-8111-111111111111";
const mocks = vi.hoisted(() => ({ candidates: [] as unknown[], detail: vi.fn(),
  storePreview: vi.fn(async () => ({ data: "preview-1", error: null })),
  existing: null as unknown, quotes: vi.fn(async () => [] as unknown[]) }));
vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()), randomUUID: () => FIXED_ID }));
vi.mock("@/lib/server/price-book", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/price-book")>()), listQuotes: mocks.quotes }));
vi.mock("@/lib/server/targets", () => ({ activeProfile: vi.fn(async () => ({ id: "target-1", rev: 3,
  training_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 },
  rest_macros: { kcal: 2000, protein: 120, carbs: 200, fat: 70 } })) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: mocks.storePreview }) }));
vi.mock("@/lib/server/recipe-candidates", () => ({
  loadRecipeCandidates: vi.fn(async () => ({ candidates: mocks.candidates,
    noResultReasons: [], rulesFingerprint: "rules-1" })), loadRecipeDetail: mocks.detail }));
vi.mock("@/lib/shopping/repository", () => ({
  getPeriod: vi.fn(async () => mocks.existing), listPantry: vi.fn(async () => []) }));
vi.mock("@/lib/server/day-context", () => ({ loggedEntries: vi.fn(async () => []) }));
vi.mock("@/lib/recipes/slot-target", () => ({
  authoritativeSlotTarget: vi.fn(() => ({ kcal: 200, protein: 20, carbs: 20, fat: 5 })) }));
const { previewShopping } = await import("@/lib/server/recipe-plan");
const { activeProfile } = await import("@/lib/server/targets");
const COVERAGE = "Price coverage is incomplete; the budget cannot be confirmed.";
const priceDraft = previewDraft({ mealCoverage: ["breakfast", "lunch"], budgetAmount: 40 });
const settings = (slotTimes: Record<string, string> = {}, extra: Record<string, Row[]> = {}) => ({
  recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
  user_settings: [{ meals_per_day: 3, diet_prefs: null, slot_times: slotTimes, shift_minutes: 0 }], ...extra });
const preview = (tables: Record<string, Row[]>, draft = priceDraft, extra: Row = {}) =>
  previewShopping(fakeClient(tables), "user-1", { draft, basket: [], ...extra });
const fixture = JSON.parse(readFileSync(
  new URL("./preview-flag-off.fixture.json", import.meta.url), "utf8")) as Record<string, unknown>;
const quoteFor = (key: string, id: string) => ({ id, key, storeId: null, storeName: null, basis: "per_weight" as const,
  amount: 5, quantity: 1, unit: "kg" as const, gramsPerUnit: 1000, currency: "USD", source: "manual" as const,
  observedAt: new Date().toISOString(), createdAt: new Date().toISOString() });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-01T12:00:00Z") });
  mocks.candidates = [oatsRecipe, bowlRecipe]; mocks.existing = null;
  mocks.detail.mockReset(); mocks.storePreview.mockClear();
  mocks.quotes.mockReset().mockResolvedValue([]); vi.stubEnv("PRICE_BOOK_ENABLED", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
describe("shopping preview with price book off and on", () => {
  it("matches pre-change budget notes and byte-identical fixtures when off", async () => {
    const newRes = await preview(settings());
    expect([newRes.compromise.includes(COVERAGE), newRes.price.unknownReasons.length > 0,
      "priceSummary" in newRes, JSON.stringify(newRes)]).toEqual([true, true, false, JSON.stringify(fixture.newList)]);
    const period = { id: FIXED_ID, userId: "user-1", ...priceDraft, title: null, planRevision: 0, revision: 4 };
    mocks.existing = { period, purchaseWindows: [], readComplete: true, lines: [{
      id: "man-1", periodId: FIXED_ID, origin: "manual", name: "Birthday candles", identity: null,
      category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
      purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: "kids", revision: 2 }] };
    expect(JSON.stringify(await preview(settings(), priceDraft, { periodId: FIXED_ID, expectedRevision: 4 })))
      .toBe(JSON.stringify(fixture.savedList));
  });
  it("emits summary without planner notes, prices from quotes, degrades cleanly, and guards partial reads", async () => {
    vi.stubEnv("PRICE_BOOK_ENABLED", "on");
    const unpriced = await preview(settings());
    expect(unpriced.priceSummary).toMatchObject({ currency: "USD", budgetAmount: 40, requiredLines: 2,
      pricedLines: 0, unpricedLines: 2, estimatedCheckoutAmount: null, readComplete: true });
    expect([unpriced.compromise.includes(COVERAGE), unpriced.informationalIssues.includes(COVERAGE),
      unpriced.informationalIssues.some((t) => t.startsWith("Price or purchase quantity")),
      unpriced.price.unknownReasons, unpriced.price]).toEqual([false, false, false, [],
      expect.objectContaining({ currency: "USD", requiredLines: 2, pricedLines: 0 })]);
    mocks.quotes.mockResolvedValue(unpriced.lines.map((row, i) => quoteFor(quoteKeyForLine(row), `q${i}`)));
    expect((await preview(settings())).priceSummary).toMatchObject({ requiredLines: 2, pricedLines: 2,
      knownSubtotal: 2, estimatedCheckoutAmount: 2, budgetMet: true, budgetAmount: 40 });
    mocks.quotes.mockRejectedValue(new Error("price book down"));
    const degraded = await preview(settings());
    expect(["priceSummary" in degraded, degraded.compromise.includes(COVERAGE), degraded.price.unknownReasons.length > 0])
      .toEqual([false, true, true]);
    const period = { id: FIXED_ID, userId: "user-1", ...priceDraft, title: null, planRevision: 0, revision: 4 };
    mocks.existing = { period, purchaseWindows: [], lines: [], readComplete: false };
    await expect(preview(settings(), priceDraft, { periodId: FIXED_ID, expectedRevision: 4 }))
      .rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
    const planner = readFileSync(new URL("../../lib/shopping/planner.ts", import.meta.url), "utf8");
    expect([planner.includes(COVERAGE), planner.includes("Estimated checkout cost exceeds the selected budget.")])
      .toEqual([true, true]);
  });
});

describe("previewShopping with an accepted recipe selection (S1)", () => {
  const chosen = eligible({ recipeId: "chosen", revisionId: "chosen-v1", name: "Lentil soup",
    ingredients: [ingredient({ seq: 1, name: "lentils", foodRefId: "lentils" })] });
  const better = eligible({ recipeId: "better", revisionId: "better-v1", name: "Bean stew",
    nutritionPerServing: { kcal: { value: 200, status: "known", sourceRevisionId: 1 },
      protein: { value: 20, status: "known", sourceRevisionId: 1 } } });
  const draft = previewDraft({ variety: "high" });
  const acceptedRow = { id: FIXED_ID, user_id: "user-1", local_date: "2026-10-01", slot_id: "meal-3",
    recipe_id: "chosen", recipe_revision_id: "chosen-v1", recipe_name: "Lentil soup",
    serving_fraction: 1.5, plan_revision: 4, superseded_at: null };
  const tables = (selections: Row[] = [acceptedRow]) => ({
    recipe_plan_state: [{ rev: 7 }], user_settings: [{ meals_per_day: 3, diet_prefs: null }],
    recipe_plan_selections: selections,
  });
  const storedProof = () => (mocks.storePreview.mock.calls.at(-1) as unknown as
    [string, { p_proof: { choices: Row[] } }])[1].p_proof;
  beforeEach(() => { mocks.candidates = [chosen, better]; });
  it("keeps the accepted slot, buys it, and re-plans if superseded", async () => {
    const res = await preview(tables(), draft);
    expect(res.blockingIssues).toEqual([]);
    expect(res.informationalIssues).toContain("Keeps your chosen Lentil soup on 2026-10-01 Meal 3.");
    expect(res.choices.filter((r) => r.localDate === "2026-10-01")).toEqual([expect.objectContaining({
      id: FIXED_ID, keptSelectionId: FIXED_ID, recipeRevisionId: "chosen-v1", servingFraction: 1.5, planRevision: 4 })]);
    const [lentils, proof] = [res.lines.find((l) => l.name === "lentils"), storedProof()];
    expect([res.choices.find((r) => r.localDate === "2026-10-02"), lentils?.sources.map((s) => s.localDate),
      lentils?.needGrams, proof.choices.find((r) => r.localDate === "2026-10-01"),
      proof.choices.find((r) => r.localDate === "2026-10-02"),
      "keptSelectionId" in proof.choices.find((r) => r.localDate === "2026-10-02")!])
      .toEqual([expect.objectContaining({ id: "", expectedSelectionId: null }), ["2026-10-01"], 75,
        expect.objectContaining({ keptSelectionId: FIXED_ID, expectedSelectionId: FIXED_ID, expectedPlanRevision: 4,
          servingsConsumed: 1.5, batchId: `kept:${FIXED_ID}`, preparedOn: "2026-10-01" }),
        expect.objectContaining({ expectedSelectionId: null }), false]);
    const replanned = await preview(tables([{ ...acceptedRow, superseded_at: "2026-09-30T12:00:00Z" }]), draft);
    expect([replanned.choices.every((r) => !r.keptSelectionId), replanned.choices.map((r) => r.localDate),
      replanned.informationalIssues.some((i) => i.startsWith("Keeps your chosen")), replanned.choices[0]])
      .toEqual([true, ["2026-10-01", "2026-10-02"], false, expect.objectContaining({ id: "", expectedSelectionId: null })]);
  });
  it("loads accepted recipes outside candidates at accepted revision and blocks changed, withdrawn, or ineligible", async () => {
    mocks.candidates = [better];
    mocks.detail.mockResolvedValueOnce({ recipe: chosen, rulesFingerprint: "rules-1" });
    expect((await preview(tables(), draft)).choices.find((r) => r.localDate === "2026-10-01")?.keptSelectionId).toBe(FIXED_ID);
    const cases: [() => void, string, boolean][] = [
      [() => mocks.detail.mockResolvedValueOnce({ recipe: { ...chosen, revisionId: "chosen-v2" }, rulesFingerprint: "rules-1" }),
        "changed in the recipe catalog. Choose that meal again before planning this period.", false],
      [() => mocks.detail.mockRejectedValueOnce(new HttpError(410, "recipe_withdrawn", "gone")),
        "is no longer in the recipe catalog. Choose that meal again before planning this period.", true],
      [() => { mocks.candidates = [{ ...chosen, eligibility: { status: "blocked",
        reasons: [{ message: "Contains an avoided food." }] } }, better]; },
      "no longer fits your food rules. Choose another recipe for that meal first.", false],
    ];
    for (const [setup, suffix, checkDay2] of cases) {
      setup();
      const res = await preview(tables(), draft);
      expect(res.blockingIssues).toContain(`Your chosen Lentil soup on 2026-10-01 Meal 3 ${suffix}`);
      expect(res.choices.some((r) => r.localDate === "2026-10-01")).toBe(false);
      if (checkDay2) expect(res.choices.find((r) => r.localDate === "2026-10-02")).toBeDefined();
    }
    mocks.candidates = [better];
    mocks.detail.mockRejectedValueOnce(new HttpError(503, "recipe_catalog_unavailable"));
    await expect(preview(tables(), draft)).rejects.toMatchObject({ status: 503 });
  });
});
describe("schedule occasions (O4) and ticked meals (E2E-3)", () => {
  it("places by slot clock, handles fallbacks/edits, and names meals on unfilled/edit issues", async () => {
    const late = { "meal-1": "10:30", "meal-2": "15:30", "meal-3": "19:00" };
    const run = (mealCoverage: string[], slotTimes: Record<string, string> = {}, extra: Record<string, Row[]> = {}) =>
      preview(settings(slotTimes, extra), previewDraft({ mealCoverage }));
    expect((await run(["breakfast"])).choices.map((r) => [r.localDate, r.slotId, r.recipeName])).toEqual([
      ["2026-10-01", "meal-1", "Overnight oats"], ["2026-10-02", "meal-1", "Overnight oats"]]);
    const lunch = await run(["lunch"], late);
    expect([lunch.choices.map((r) => [r.slotId, r.recipeName]), lunch.blockingIssues])
      .toEqual([[["meal-1", "Steak bowl"], ["meal-1", "Steak bowl"]], []]);
    const missing = await run(["breakfast"], late);
    expect(missing.choices.map((r) => r.slotId)).toEqual(["meal-1", "meal-1"]);
    expect(missing.informationalIssues).toContain("No meal in your schedule falls at breakfast time on "
      + "2026-10-01, 2026-10-02; breakfast is planned in Meal 1 instead.");
    const moved = await run(["breakfast"], {}, { plan_days: [{ user_id: "user-1", local_date: "2026-10-02",
      rev: 1, eaten_slots: {}, swaps: {}, item_overrides: { "meal-1": { baseMealId: null,
        components: [], followPlan: true, time: "11:00" } } }] });
    expect([moved.choices.map((r) => [r.localDate, r.slotId, r.recipeName]),
      moved.informationalIssues.includes("No meal in your schedule falls at breakfast time on "
        + "2026-10-02; breakfast is planned in Meal 1 instead.")])
      .toEqual([[["2026-10-01", "meal-1", "Overnight oats"], ["2026-10-02", "meal-1", "Steak bowl"]], true]);
    mocks.candidates = [];
    const empty = await run(["breakfast"], late);
    expect([empty.choices, empty.informationalIssues.some((l) => l.includes("is planned in")),
      empty.blockingIssues.some((l) => l.startsWith("No lunch recipe fits Meal 1 on 2026-10-01: ")),
      empty.blockingIssues.some((l) => l.includes("for meal-1"))]).toEqual([[], false, true, false]);
    expect(empty.informationalIssues).toContain("Breakfast is not planned on 2026-10-01, 2026-10-02: "
      + "no free meal in your schedule falls at breakfast time.");
    mocks.candidates = [oatsRecipe, bowlRecipe];
    const edited = await run(["lunch"], late, { plan_days: [{ user_id: "user-1", local_date: "2026-10-01",
      rev: 1, eaten_slots: {}, swaps: { "meal-1": "swap-1" }, item_overrides: {} }] });
    expect(edited.blockingIssues).toContain("Lunch (Meal 1) on 2026-10-01 has a saved edit or swap.");
  });
  it("skips a meal ticked eaten and still blocks an uneaten edited slot", async () => {
    mocks.candidates = [eligible({ recipeId: "soup", revisionId: "soup-v1", name: "Lentil soup",
      ingredients: [ingredient({ seq: 1, name: "lentils", foodRefId: "lentils" })] })];
    const eatenAt = "2026-10-01T08:05:00.000Z";
    const ticked = { user_id: "user-1", local_date: "2026-10-01", rev: 2, day_type_override: null, swaps: {},
      eaten_slots: { "meal-1": { eaten_at: eatenAt, changed_at: eatenAt } },
      item_overrides: { "meal-1": frozenTick(undefined, { baseMealId: "suggested:oats",
        title: "Oats with berries", components: [] }, tickMutationId("2026-10-01", "meal-1", eatenAt)) } };
    expect(ticked.item_overrides["meal-1"]).not.toHaveProperty("followPlan");
    const d = previewDraft({ mealCoverage: ["meal-1"], variety: "high" });
    const tables = (plan_days: Row[]) => ({ recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
      user_settings: [{ meals_per_day: 3, diet_prefs: null }], plan_days });
    const skipped = await preview(tables([ticked]), d);
    expect([skipped.blockingIssues, skipped.choices.map((r) => `${r.localDate}:${r.slotId}`)])
      .toEqual([[], ["2026-10-02:meal-1"]]);
    const blocked = await preview(tables([{ ...ticked, eaten_slots: {} }]), d);
    expect(blocked.blockingIssues).toHaveLength(1);
    expect(blocked.blockingIssues[0]).toMatch(/Meal 1\)? on 2026-10-01 has a saved edit or swap\.$/);
  });
});

describe("previewShopping part-way through a list", () => {
  const draft = previewDraft({ endDate: "2026-10-04" });
  const run = (now: string, over: Partial<typeof draft> = {}, zone: string | null = null, extra: Record<string, Row[]> = {}, body: Row = {}) => {
    vi.setSystemTime(new Date(now));
    return previewShopping(fakeClient({ recipe_plan_state: [{ rev: 1 }], recipe_plan_selections: [],
      user_settings: [{ meals_per_day: 3, diet_prefs: null, time_zone: zone }], ...extra }, true),
    "user-1", { draft: { ...draft, ...over }, basket: [], ...body });
  };
  const dates = (res: Awaited<ReturnType<typeof run>>) => res.choices.map((r) => r.localDate);
  const proof = () => (mocks.storePreview.mock.calls.at(-1) as unknown as [string, { p_proof: {
    authorityDate: string; period: { startDate: string }; choices: Row[]; replenishment: { lines: unknown[] }[] } }])[1].p_proof;

  it("plans and shops for today and later only, and says so", async () => {
    vi.mocked(activeProfile).mockClear();
    const res = await run("2026-10-03T12:00:00Z");
    expect(dates(res)).toEqual(["2026-10-03", "2026-10-04"]);
    expect([...new Set(res.lines.flatMap((l) => l.sources.map((r) => r.localDate)))].sort()).toEqual(["2026-10-03", "2026-10-04"]);
    expect(res.informationalIssues).toContain("This plan starts on 2026-10-03, because the days before it have passed.");
    expect(vi.mocked(activeProfile).mock.calls.map((c) => c[2])).toEqual(["2026-10-03"]);
    expect([proof().authorityDate, proof().period.startDate, proof().choices.length]).toEqual(["2026-10-03", "2026-10-01", 2]);
  });

  it("does not let a meal, an edit or a target change on a day already gone hold up the plan", async () => {
    const res = await run("2026-10-03T12:00:00Z", {}, null, {
      plan_days: [{ user_id: "user-1", local_date: "2026-10-01", rev: 2, eaten_slots: {}, item_overrides: {}, day_type_override: null,
        swaps: { "meal-3": { id: "saved" } } }],
      recipe_plan_selections: [{ id: FIXED_ID, user_id: "user-1", local_date: "2026-10-02", slot_id: "meal-3", recipe_id: "gone",
        recipe_revision_id: "gone-v1", recipe_name: "Lentil soup", serving_fraction: 1, plan_revision: 4, superseded_at: null }],
      target_profiles: [{ id: "target-1", user_id: "user-1", effective_from: "2026-10-02" }],
    });
    expect([res.blockingIssues, dates(res)]).toEqual([[], ["2026-10-03", "2026-10-04"]]);
    await expect(run("2026-10-03T12:00:00Z", {}, null, { target_profiles: [{ id: "target-2", user_id: "user-1", effective_from: "2026-10-04" }] }))
      .rejects.toMatchObject({ code: "target_changes_in_period", message: expect.stringContaining("Plan 2026-10-03 through 2026-10-03") });
  });

  it("keeps the evening in the US on its own day when it is already the next day in UTC", async () => {
    const evening = "2026-10-03T02:30:00Z"; // 20:30 on 2 October in Denver
    expect(dates(await run(evening, { timezone: "UTC" }, "America/Denver"))).toEqual(["2026-10-02", "2026-10-03", "2026-10-04"]);
    expect(dates(await run(evening, { timezone: "America/Denver" }))).toEqual(["2026-10-02", "2026-10-03", "2026-10-04"]);
    // The account's own zone wins over the zone the list was made in.
    expect(dates(await run(evening, { timezone: "America/Denver" }, "Asia/Tokyo"))).toEqual(["2026-10-03", "2026-10-04"]);
    // The last day still counts until it ends where the person is.
    expect(dates(await run("2026-10-05T05:30:00Z", {}, "America/Denver"))).toEqual(["2026-10-04"]);
  });

  it("takes the phone's own day first, so a traveller does not lose today", async () => {
    const at = "2026-10-02T00:30:00Z", oneDay = { endDate: "2026-10-01" }; // 18:30 on 1 October in Denver, 2 October in Tokyo
    expect(dates(await run(at, oneDay, "Asia/Tokyo", {}, { today: "2026-10-01" }))).toEqual(["2026-10-01"]);
    await expect(run(at, oneDay, "Asia/Tokyo")).rejects.toMatchObject({ code: "bad_period" });
    // A phone whose day cannot be right does not count.
    expect(dates(await run(at, {}, "Asia/Tokyo", {}, { today: "2026-09-20" }))).toEqual(["2026-10-02", "2026-10-03", "2026-10-04"]);
  });

  it("says how much more is needed when a bought item went partly to days already gone", async () => {
    mocks.candidates = [bowlRecipe];
    const list = { ...draft, people: 1 }, beef = (await run("2026-10-01T12:00:00Z", list)).lines.find((l) => l.name === "beef")!;
    const perDay = beef.sources[0].requiredGrams!;
    expect([beef.sources.length, beef.needGrams]).toEqual([4, perDay * 4]);
    const existing = (checked: boolean) => ({ period: { id: FIXED_ID, userId: "user-1", ...list, title: null, planRevision: 1, revision: 4 },
      purchaseWindows: [], readComplete: true, lines: [{ ...beef, id: "beef-1", periodId: FIXED_ID, checked, revision: 2 }] });
    const body = { periodId: FIXED_ID, expectedRevision: 4 }, note = /^beef is marked bought/;
    const again = async (people: number, checked = true) => {
      mocks.existing = existing(checked); return (await run("2026-10-03T12:00:00Z", { people }, null, {}, body)).informationalIssues.filter((t) => note.test(t));
    };
    expect(await again(2)).toEqual([`beef is marked bought, but this plan needs about ${Math.ceil(perDay * 2)} g more.`]);
    expect([await again(1), await again(2, false)]).toEqual([[], []]);
    // A longer list carries the mark on the week: three days are left of seven, for two people now.
    mocks.existing = { ...existing(false), purchaseWindows: [{ id: "w1", periodId: FIXED_ID, lineId: "beef-1", windowStartDate: "2026-10-01",
      windowEndDate: "2026-10-07", needGrams: perDay * 7, confirmedStockGrams: 0, buyGrams: null, checked: true, note: null, revision: 1 }] };
    (mocks.existing as { lines: { sources: unknown[] }[] }).lines[0].sources = [1, 2, 3, 4, 5, 6, 7]
      .map((d) => ({ ...beef.sources[0], localDate: `2026-10-0${d}` }));
    expect((await run("2026-10-05T12:00:00Z", { people: 2, endDate: "2026-10-10" }, null, {}, body)).informationalIssues.filter((t) => note.test(t)))
      .toEqual([`beef is marked bought, but this plan needs about ${Math.ceil(perDay * 3)} g more.`]);
  });

  it("refuses a list whose days are all in the past and stores nothing", async () => {
    await expect(run("2026-10-05T06:30:00Z", {}, "America/Denver")).rejects.toMatchObject({ status: 400, code: "bad_period",
      message: "Every day on this list has passed. Choose new dates, then plan again." });
    expect(mocks.storePreview).not.toHaveBeenCalled();
  });

  it("keeps every week in the stored plan but shows only the weeks that are left", async () => {
    const res = await run("2026-10-09T12:00:00Z", { endDate: "2026-10-10" });
    expect(dates(res)).toEqual(["2026-10-09", "2026-10-10"]);
    expect(proof().replenishment.map((r) => r.lines.length > 0)).toEqual([false, true]);
    expect(res.replenishment.map((r) => r.window.startDate)).toEqual(["2026-10-08"]);
  });

  it("plans every day of a list that has not started", async () => {
    const res = await run("2026-09-20T12:00:00Z");
    expect(dates(res)).toEqual(["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]);
    expect(res.informationalIssues.some((t) => t.startsWith("This plan starts on"))).toBe(false);
  });
});
