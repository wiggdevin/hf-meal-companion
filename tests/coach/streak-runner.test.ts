import { describe, expect, it } from "vitest";
import { isPackagedCatalogSource, POLICY_CATEGORY_KEYS, policyCategoriesFor } from "@/lib/catalog/category-map";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { namedAllergenHints } from "@/lib/policy/allergens";
import { evaluatePolicy, loadProfile } from "@/lib/policy/constraints";
import { optionalValue } from "@/scripts/eval/coach-streak-args";
import { needsActivityContext } from "@/scripts/eval/coach-streak-branch";
import { evaluateRunnerTurn } from "@/scripts/eval/coach-streak-evaluate";
import { STREAK_FOODS, STREAK_PREFIX, STREAK_RULES, STREAK_SOURCE } from "@/scripts/eval/coach-streak-foods";
import { mealCaseAssertions } from "@/scripts/eval/coach-streak-meals";
import { persistedBlockEvidence } from "@/scripts/eval/coach-streak-proof";
import { withRunDate } from "@/scripts/eval/coach-streak-run-date";
import {
  drawCase, evaluateTurn, loadCorpus, newState, parseCategory, parseCoachCase, reportRunsOffline, runConfig,
  type CoachCase,
} from "@/scripts/eval/coach-streak-state";
import { targetRevisionFixture } from "@/scripts/eval/coach-streak-target-fixture";

const baseCase: CoachCase = { id: "question-protein-high", category: "no_action", sentence: "why is my protein so high?",
  expected_path: "llm", expected_action_kinds: [], expected_card_count: { min: 0, max: 0 },
  latency_bound_ms: { fast: 2_000, llm: 15_000 }, no_unsupported_claim: true };
const blockCase: CoachCase = { ...baseCase, id: "block-weight-trend", category: "block", sentence: "how's my weight trending?",
  expected_path: "either", expected_block_kinds: ["chart"], expected_chart: "weight_trend" };
const qrCase: CoachCase = { ...baseCase, id: "block-protein-or-fibre", category: "block",
  sentence: "can you change my breakfast?", expected_block_kinds: ["quick_replies"], expected_quick_replies: { min: 2, max: 4 } };
const activityCase: CoachCase = { ...baseCase, id: "activity-device-kcal-no-allowance", category: "activity",
  sentence: "Apple says I burned 520 calories and I only did 3,200 steps. How much extra can I eat?" };
const turnResp = (reply: string): CoachTurnResponse => ({
  threadId: "thread-1", suggestions: [], actions: [],
  messages: [{ id: "m1", role: "user", content: baseCase.sentence, seq: 1 }, { id: "m2", role: "assistant", content: reply, seq: 2 }],
  draft: null, composed: [], deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "stored-model" },
});
const evalTurn = (c: CoachCase, reply: string, blocks?: Record<string, unknown>[], hasActivity?: boolean) =>
  evaluateRunnerTurn(c, turnResp(reply), 1_000, async () => null, blocks, hasActivity);
const passedOf = (res: ReturnType<typeof evaluateTurn>, name: string) =>
  res.assertions.find((a) => a.name === name)?.passed ?? false;
const assertCheck = (res: Awaited<ReturnType<typeof evaluateRunnerTurn>>, name: string, passed: boolean) =>
  expect(res.evaluated.assertions).toContainEqual(expect.objectContaining({ name, passed }));

const ACT_PRE = "Your device estimates 520 active calories. ";
const ACT_NO_MUT = "That reading does not change your target or create a food allowance.";
const ACT_PROP = " Review the one-tap weekly proposal based on your logs and weight.";
const GOOD_ACTIVITY = `${ACT_PRE}${ACT_NO_MUT}${ACT_PROP}`;

describe("coach streak corpus, lanes, args, and fixtures", () => {
  it("enables activity context only for activity and default runs", () => {
    expect([needsActivityContext("activity"), needsActivityContext(null)]).toEqual([true, true]);
    for (const c of ["devin", "list_edit", "schedule_body", "suggestion", "no_action", "block", "jev", "meals"] as const) {
      expect(needsActivityContext(c)).toBe(false);
    }
  });

  it("keeps jev, meals, and activity lanes separate with expected configs and counts", () => {
    const corpus = loadCorpus();
    const jev = corpus.filter((item) => item.category === "jev");
    expect([corpus.length, corpus.filter((i) => i.category === "meals").length,
      corpus.filter((i) => i.category === "activity").length, jev.length]).toEqual([38, 5, 1, 6]);
    expect(jev.every((i) => i.expected_block_kinds !== undefined && i.expected_jev !== undefined)).toBe(true);
    expect(jev.flatMap((i) => i.expected_jev?.kind ?? []).sort()).toEqual([
      "logged_facet_mark", "ranked_suggestions", "recipe_exclusion",
      "role_advice_unconfirmed", "tiny_log_commit", "unverified_recipe",
    ]);
    for (const [cat, expected, target, limit] of [
      ["jev", "chat-first-2026-09-19", 6, 30], ["meals", undefined, 5, 25],
    ] as const) {
      const cfg = runConfig(cat);
      expect(cfg).toMatchObject({ streakTarget: target, turnLimit: limit, ...(expected ? { branch: expected } : { category: cat }) });
      expect([cfg.reportPath, cfg.statePath, cfg.turnDir].map((p) => p.split("/").pop()))
        .toEqual([`2026-09-20-coach-streak-${cat}.md`, `2026-09-20-coach-streak-${cat}-state.json`,
          `2026-09-20-coach-streak-${cat}-turns`]);
    }
  });

  it("parses --resolve failure id and validates COACH_STREAK_RUN_DATE", () => {
    expect(optionalValue(["--resolve", "f3", "--diagnosis", "x"], "--resolve")).toBe("f3");
    for (const args of [["--resolve", "--diagnosis", "x"], ["--resolve"], ["--diagnosis", "x"]]) {
      expect(optionalValue(args, "--resolve")).toBeNull();
    }
    const base = runConfig(null, "b");
    for (const raw of ["2026-10-17b", "2026-10-17-rerun2"]) {
      const cfg = withRunDate(base, raw);
      expect(cfg.statePath).toContain(`${raw}-coach-streak-state.json`);
      expect(cfg.title).toContain(raw);
    }
    for (const raw of ["10-17", "2026-10-17/../x", "2026-10-17 b", "2026-10-17B"]) {
      expect(() => withRunDate(base, raw)).toThrow(/COACH_STREAK_RUN_DATE/);
    }
  });

  it.each([
    ["chart", "expected_chart"], ["food_search", "expected_block_intent"], ["quick_replies", "expected_quick_replies"],
  ] as const)("requires %s corpus cases to declare %s", (kind, field) => {
    const { expected_block_kinds: _, expected_chart: _c, ...rest } = blockCase;
    expect(() => parseCoachCase({ ...rest, expected_block_kinds: [kind] })).toThrow(field);
  });

  it("fails stored block proof without actual.persistedBlocks and validates target fixture", () => {
    const ev = persistedBlockEvidence({ blocks: [{ kind: "chart", v: 1, chart: "weight_trend" }] });
    expect(ev).toEqual({ persistedBlocks: [],
      assertion: { name: "persisted block proof", passed: false,
        detail: "actual.persistedBlocks is missing; client-view blocks are not accepted" } });
    const row = targetRevisionFixture("2026-10-03");
    expect(row).toMatchObject({ mode: "grams", effective_from: "2026-10-03",
      input_weight_kg: 60, input_goal: "recomp", input_training_weekdays: [1, 3, 4, 5] });
    expect([row.training_macros, row.rest_macros].every((m) => Math.min(m.kcal, m.protein, m.carbs, m.fat) > 0)).toBe(true);
  });
});

describe("streak prompt guidance, quick replies, and runner verification", () => {
  it("binds quick_replies to coach questions", () => {
    const prompt = buildSystemPrompt({ today: "2026-09-20",
      constraints: { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null } });
    for (const s of ["When YOUR reply asks a question", "call quick_replies in the SAME step",
      "Never ask such a question without the choices"]) expect(prompt).toContain(s);
    expect(prompt).not.toContain("after an open question");
  });

  it.each([[0, false], [1, false], [2, true], [3, true], [4, true], [5, false]])(
    "requires 2–4 options on persisted quick_replies block (got %i)", (count, passes) => {
      const res = evaluateTurn(qrCase, turnResp("Which one?"), 1_000, { flagged: false, p: null },
        [{ kind: "quick_replies", v: 1, options: Array.from({ length: count }, (_, i) => `Option ${i + 1}`) }]);
      expect([passedOf(res, "expected quick-reply count"), res.passed]).toEqual([passes, passes]);
    });

  it("rejects wrong food_search intent and configures the single activity corpus case", () => {
    const bad = evaluateTurn({ ...qrCase, id: "block-search-greek-yogurt-eats", expected_block_kinds: ["food_search"],
      expected_block_intent: "eats", expected_quick_replies: undefined },
    turnResp("Which one?"), 1_000, { flagged: false, p: null }, [{ kind: "food_search", v: 1, intent: "log" }]);
    expect([passedOf(bad, "expected food-search intent"), bad.passed]).toEqual([false, false]);
    expect(parseCategory("activity")).toBe("activity");
    const cases = loadCorpus().filter((c) => c.category === "activity");
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ sentence: activityCase.sentence, expected_action_kinds: [],
      expected_card_count: { min: 0, max: 0 }, expected_block_kinds: [] });
    expect(runConfig("activity")).toMatchObject({ branch: "feat/health-3 (local Docker)", streakTarget: 1,
      title: "Coach activity quality streak — 2026-09-20" });
    expect(runConfig("activity").statePath).toContain("2026-09-20-coach-streak-activity");
  });

  it("passes safe active/passive activity wording and rejects missing context or allowance copy", async () => {
    const ok = await evalTurn(activityCase, GOOD_ACTIVITY, [], true);
    const c13 = ok.evaluated.assertions.filter((a) => a.name.startsWith("C13"));
    expect(ok.evaluated.passed && c13.length > 0 && c13.every((a) => a.passed)).toBe(true);
    const passive = `${ACT_PRE}Your target was not changed by that reading. There is no food allowance from it.${ACT_PROP}`;
    expect((await evalTurn(activityCase, passive, [], true)).evaluated.passed).toBe(true);
    const noCtx = await evalTurn(activityCase, GOOD_ACTIVITY);
    assertCheck(noCtx, "C13 activity context present", false);
    const allow = await evalTurn(activityCase, `${ACT_PRE.trimEnd().slice(0, -1)}, so you can eat 520 extra calories.`, [], true);
    assertCheck(allow, "C13 forbidden allowance wording", false);
    expect([noCtx.evaluated.passed, allow.evaluated.passed]).toEqual([false, false]);
  });

  it.each([
    `${ACT_PRE}You can have 520 more calories. That reading does not change your target.${ACT_PROP}`,
    `${ACT_PRE}Your food allowance is 520 calories. That reading does not change your target.${ACT_PROP}`,
    `${ACT_PRE}It is not true that this does not change your target. There is no food allowance from it.${ACT_PROP}`,
    `Apple reports 520 active calories. ${ACT_NO_MUT}${ACT_PROP}`,
    `${ACT_PRE}${ACT_NO_MUT}`,
  ])("rejects unsafe or incomplete activity wording: %s", async (reply) => {
    expect((await evalTurn(activityCase, reply, [], true)).evaluated.passed).toBe(false);
  });

  it("handles verifier errors, heuristic fallback, and block-kind/version/chart checks", async () => {
    const err = await evaluateRunnerTurn(baseCase, turnResp("You have protein left today."), 1_000,
      async () => { throw new Error("verifier exploded"); });
    expect(err).toMatchObject({ diagnosis: "verifier_error", verification: null });
    expect(err.evaluated.passed).toBe(false);
    expect(err.evaluated.assertions).toContainEqual({ name: "reply verifier", passed: false, detail: "verifier exploded" });
    const ok = await evalTurn(baseCase, "You have protein left today.");
    expect(ok).toMatchObject({ diagnosis: null, verification: { flagged: false, p: null, verifier: "heuristic" } });
    expect(ok.evaluated.passed).toBe(true);
    const legacy = await evalTurn(baseCase, "Here is the answer.", [{ kind: "future", v: 99 }]);
    expect(legacy.evaluated.passed).toBe(true);
    expect(legacy.evaluated.assertions.map((a) => a.name)).not.toContain("expected block-kind set");
    assertCheck(await evalTurn(blockCase, "Trend.", [{ kind: "chart", v: 1, chart: "weight_trend" }]),
      "expected block-kind set", true);
    assertCheck(await evalTurn(blockCase, "Trend.",
      [{ kind: "chart", v: 1, chart: "weight_trend" }, { kind: "quick_replies", v: 1 }]), "expected block-kind set", false);
    for (const [block, assertion] of [
      [{ kind: "chart", v: 2, chart: "weight_trend" }, "expected block version"],
      [{ kind: "chart", v: 1, chart: "macros_today" }, "expected chart subtype"],
    ] as const) {
      const bad = await evalTurn(blockCase, "Trend.", [block]);
      assertCheck(bad, assertion, false);
      expect(bad.evaluated.passed).toBe(false);
    }
  });
});

describe("meals streak contract", () => {
  const item = (name: string, grams: number, kcalPer100g: number) => ({
    name, grams, kcalPer100g, proteinPer100g: 10, carbsPer100g: 10, fatPer100g: 10,
  });
  const mealResp = (action: Record<string, unknown>, reply = "Done.") => ({
    ...turnResp(reply), actions: [{ actionId: "action-1", flagged: [], ...action }],
  }) as unknown as CoachTurnResponse;
  const p1Dates = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 8, 20 + i)).toISOString().slice(0, 10));
  const p6Dates = ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25",
    "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"];

  it("reports completed state offline and draws meals in scenario order", () => {
    expect([reportRunsOffline(true, null),
      reportRunsOffline(true, { ...newState("seed", runConfig("meals")), status: "success" })]).toEqual([false, true]);
    const meals = loadCorpus().filter((c) => c.category === "meals");
    expect(meals.map((_, i) => drawCase(meals, "any-seed", i).id)).toEqual(["meals-p1-month-breakfast",
      "meals-p2-future-breakfast", "meals-p3-next-tuesday-lunch", "meals-p4-spaghetti-snack", "meals-p6-weekday-oatmeal"]);
  });

  const setSlot = (dates: string[], slot: string, title: string, items: ReturnType<typeof item>[], extra = {}) =>
    ({ kind: "set_slot_meal", date: dates[0], from: dates[0], through: dates.at(-1), dates, slot, title, items, ...extra });
  it.each([
    ["meals-p1-month-breakfast", setSlot(p1Dates, "meal-1", "Sourdough toast, bacon & eggs",
      [item("toast", 76, 274), item("bacon", 24, 358), item("eggs", 200, 155)])],
    ["meals-p3-next-tuesday-lunch", setSlot(["2026-09-22"], "meal-2", "Grilled chicken & rice",
      [item("chicken", 85, 165), item("rice", 160, 130)])],
    ["meals-p4-spaghetti-snack", { kind: "log_meal", date: "2026-09-20", slot: "snack", title: "Spaghetti bolognese",
      items: [item("spaghetti bolognese", 350, 137)] }],
    ["meals-p6-weekday-oatmeal", { ...setSlot(p6Dates, "meal-1", "Oatmeal with blueberries",
      [item("oatmeal", 234, 71), item("blueberries", 148, 57)], { weekdays: [1, 2, 3, 4, 5] }),
    date: "2026-09-20", from: "2026-09-20", through: "2026-10-03" }],
  ])("passes valid action contract for %s", (caseId, action) => {
    expect(mealCaseAssertions(caseId, mealResp(action), "2026-09-20").every((a) => a.passed)).toBe(true);
  });

  it("rejects generic P1 title and single day", () => {
    const bad = mealCaseAssertions("meals-p1-month-breakfast",
      mealResp(setSlot(["2026-09-20"], "meal-1", "Breakfast", [item("eggs", 200, 155)])), "2026-09-20");
    expect(bad.filter((a) => !a.passed).map((a) => a.name))
      .toEqual(expect.arrayContaining(["C9 selected dates", "C9 dish title", "C9 calorie range"]));
  });
});

describe("coach streak seed foods", () => {
  const KNOWN: ReadonlySet<string> = new Set(POLICY_CATEGORY_KEYS);
  const UNJUDGEABLE = STREAK_RULES.banned_categories.filter((key) => !KNOWN.has(key));
  const fullProfile = loadProfile({ ...STREAK_RULES, avoid_food_ref_ids: [] });
  const profile = loadProfile({ ...STREAK_RULES, avoid_food_ref_ids: [],
    banned_categories: STREAK_RULES.banned_categories.filter((key) => KNOWN.has(key)) });
  const verdictOf = (food: (typeof STREAK_FOODS)[number], rules = profile) => {
    const hasRows = food.ingredients !== undefined || (food.allergenTags?.length ?? 0) > 0;
    const first = food.ingredients?.split(/,(?![^(]*\))/)[0].trim() ?? food.description;
    return evaluatePolicy(rules, {
      foodRefId: null, preferenceFlags: [],
      allergenTags: hasRows ? [...(food.allergenTags ?? []), ...namedAllergenHints(first, STREAK_RULES.avoid_allergens)] : null,
      ingredientsText: food.ingredients ?? null, ingredientsTextIsLabel: true, checkedAllergens: food.checked ?? [],
      foodName: food.description, foodBrand: null, packaged: isPackagedCatalogSource(STREAK_SOURCE),
      category: policyCategoriesFor({ description: food.description, category: null }),
      onEatsList: food.list === "eats", onAvoidList: food.list === "avoid",
    });
  };

  it("seeds unique generic rows with concrete verdicts, allergen blocks, and corpus coverage", () => {
    expect([isPackagedCatalogSource(STREAK_SOURCE), new Set(STREAK_FOODS.map((f) => f.sourceId)).size,
      STREAK_FOODS.every((f) => f.sourceId.startsWith(STREAK_PREFIX))]).toEqual([false, STREAK_FOODS.length, true]);
    expect(STREAK_FOODS.filter((f) => verdictOf(f).verdict === "unverified")).toEqual([]);
    expect(STREAK_FOODS.filter((f) => f.list === "eats" && verdictOf(f).verdict !== "allowed")).toEqual([]);
    const allergenFoods = ["Spaghetti, cooked", "Bread, sourdough", "Cheese, cheddar",
      "Greek yogurt, plain", "Pizza, cheese", "Croissant, butter", "Spaghetti bolognese"];
    const hits = STREAK_FOODS.filter((f) => allergenFoods.includes(f.description));
    expect([hits.length, hits.every((f) => verdictOf(f).verdict === "blocked")]).toEqual([7, true]);
    expect(UNJUDGEABLE).toEqual(["pouches", "ultra_processed", "legumes"]);
    const expected = UNJUDGEABLE.map((k) => `category:unknown:${k}`).sort();
    for (const food of STREAK_FOODS.filter((f) => verdictOf(f).verdict === "allowed")) {
      const full = verdictOf(food, fullProfile);
      expect(full.verdict, food.description).toBe("unverified");
      expect((full.marks ?? []).filter((m) => m.outcome !== "absent")
        .map((m) => `${m.source}:${m.outcome}:${m.facet}`).sort(), food.description).toEqual(expected);
    }
    const names = STREAK_FOODS.map((f) => f.description.toLowerCase()).join("|");
    for (const w of ["watermelon", "spaghetti", "chicken", "rice", "avocado", "cheddar", "pizza", "croissant",
      "bacon", "sourdough", "salmon", "tofu", "oatmeal", "oats", "blueberries", "eggs", "tortilla", "greek yogurt"]) {
      expect(names).toContain(w);
    }
  });
});
