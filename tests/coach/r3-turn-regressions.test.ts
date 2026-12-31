import { describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { FoodHit } from "@/lib/coach/executors";
import { localAvoidCommand } from "@/lib/profile/local-avoid-command";
import { mayReachJev } from "@/lib/profile/taste-safety";
import { EMPTY_WIRE_STEP } from "@/lib/coach/wire";
import { completedIdeasReply } from "@/lib/coach/completed-ideas";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";
import { db, finalStep, modelSteps, replyOf, toolStep, uid, stubCoachEnv, type Row } from "./_w4c3_turn_harness";

vi.mock("@/lib/server/coach-role-advice", () => ({
  applyGroundedActionPolicies: async (_a: unknown, _u: string, actions: CoachAction[]) => ({
    actions, recipeRefusals: [], logNotices: actions.flatMap((a) => a.kind === "log_meal"
      && a.flagged.length ? [`Off-plan: ${a.flagged.join(", ")}.`] : []),
  }),
}));
const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
const { withShownDay } = await import("@/lib/server/day-context");

const ID = uid("1"), ID2 = uid("2");
const cdb = (a: string[] = []) => db(a.length ? { constraint_profiles: [{ avoid_allergens: a,
  avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] } : {});
const hit = (name: string, tags: string[] = [], id = ID): FoodHit => ({ name, foodRefId: id, brand: null,
  kcalPer100g: 100, prefStatus: "eats", allergenTags: tags, category: [],
  catalogFoodRevisionId: 1, checkedAllergens: ["gluten", "dairy"], portionGrams: 150 });
const noCheck = { searchFoods: async () => [], profileRules: async () => null };
const r3 = (text: string, generate: unknown, ports: Row, allergens: string[] = [], deps: Row = {}) =>
  runTurn(cdb(allergens), cdb(), "u", { threadId: null, messageId: ID, text,
    now: "2026-11-15T09:14:00Z", tz: "America/Los_Angeles" },
  { generate: generate as never, ports: ports as never, newId: () => ID, now: () => 0, replyCheck: noCheck, ...deps });
const ideaOf = (wish: string, name: string, macros: { kcal: number; protein: number; carbs: number; fat: number },
  target: { kcal: number; protein: number; carbs: number; fat: number }, over: Row = {}) => ({
  wish, slot: null, totals: macros, target, flagged: [], fitsTarget: true, ...over,
  items: [{ name, foodRefId: ID, catalogFoodRevisionId: 1, grams: 100, kcalPer100g: macros.kcal,
    proteinPer100g: macros.protein, carbsPer100g: macros.carbs, fatPer100g: macros.fat,
    macros, verdict: "allowed" as const }],
});
const oats = (nullPortion = false) => async (_u: string, name: string) => [{
  ...(name === "oatmeal" ? hit("Oatmeal, cooked with water") : hit("Blueberries, raw", [], ID2)),
  ...(nullPortion ? { portionGrams: null } : {}) }];

stubCoachEnv();

describe("R3 actual final and tool shapes", () => {
  it("finishes a pure completed suggestion request without an unnecessary model completion", async () => {
    const m = { kcal: 160, protein: 2, carbs: 8, fat: 15 }, idea = ideaOf("snack", "Avocado", m, m);
    const generate = vi.fn().mockResolvedValueOnce(toolStep("suggest_options",
      { kind: "snack", count: 3, fitRemaining: true })).mockRejectedValue(new Error("did not answer within 5000ms"));
    const res = await r3("suggest a snack that fits my remaining macros", generate,
      { suggest: async () => [idea] }, [], { replyCheck: undefined });
    expect([generate.mock.calls.length, res.composed?.length]).toEqual([1, 1]);
    expect(replyOf(res)).toContain("cards show portions");
    expect(replyOf(res)).not.toContain("1,112");
    for (const mixed of ["suggest a snack and log 500 ml water", "suggest a snack then save it",
      "suggest a snack and explain my protein target", "don't suggest a snack"]) {
      expect(completedIdeasReply(mixed, [{ name: "suggest_options", ok: true }], [idea],
        [{ kind: "food_ideas", v: 1, id: "ideas", ideas: [idea] }])).toBeNull();
    }
    expect(completedIdeasReply("suggest a snack", [{ name: "suggest_options", ok: true }],
      [{ ...idea, flagged: ["Avocado"] }], [{ kind: "food_ideas", v: 1, id: "ideas", ideas: [idea] }])).toBeNull();
  });
  it("keeps the actual non-fitting wrap-shaped card without a generated dish summary", async () => {
    const idea = ideaOf("chicken wrap", "Chicken breast, roasted", { kcal: 165, protein: 31, carbs: 0, fat: 4 },
      { kcal: 300, protein: 9, carbs: 40, fat: 8 }, { fitsTarget: false, fitNote: "Over on protein by 22 g for this slot" });
    const generate = vi.fn().mockResolvedValueOnce(toolStep("compose_meal", { wish: "chicken wrap" }))
      .mockRejectedValue(new Error("unnecessary completion"));
    const res = await r3("make me a chicken wrap that fits my macros", generate, { compose: async () => idea }, ["gluten"]);
    expect([generate.mock.calls.length, res.composed?.length, replyOf(res)]).toEqual([1, 1,
      "Here is 1 option to review. Over on protein by 22 g for this slot."]);
    expect(res.messages.at(-1)?.blocks?.some((b) => b.kind === "food_ideas")).toBe(true);
  });
  it("keeps the actual off-plan snack record and notice without invented ingredient warnings", async () => {
    const res = await r3("I just ate spaghetti bolognese as a snack.", modelSteps(finalStep(
      "Logged 300 g of spaghetti bolognese as a snack at 01:14. This is off-plan as it contains gluten and onion/garlic.",
      { actions: [{ kind: "log_meal", date: "2026-11-15", slot: "snack", at: "01:14",
        title: "Spaghetti bolognese", items: [{ name: "Spaghetti bolognese", grams: 300 }] }],
      suggestions: [{ name: "Spaghetti bolognese", grams: 300 }] })),
    { searchFoods: async () => [hit("Spaghetti bolognese", ["gluten"])] }, ["gluten"]);
    expect(res.actions).toMatchObject([{ kind: "log_meal", slot: "snack", at: "01:14",
      items: [{ grams: 300, verdict: "blocked" }] }]);
    expect(replyOf(res)).toContain("Off-plan: Spaghetti bolognese.");
    expect(replyOf(res)).not.toContain("onion/garlic");
  });
  it("keeps weekday oatmeal actions and their raw-name suggestion mirrors", async () => {
    const res = await r3("set oatmeal with blueberries every weekday", modelSteps(finalStep(
      "Set oatmeal with blueberries for Meal 1 every weekday through November 29.", {
        actions: [{ kind: "set_slot_meal", from: "2026-11-15", through: "2026-11-29", weekdays: [1, 2, 3, 4, 5],
          slot: "meal-1", title: "Oatmeal with blueberries", items: [{ name: "oatmeal" }, { name: "blueberries" }] }],
        suggestions: [{ name: "oatmeal" }, { name: "blueberries" }] })), { searchFoods: oats() }, ["gluten", "dairy"]);
    expect(res.actions).toMatchObject([{ kind: "set_slot_meal", dates: expect.any(Array) }]);
    expect(res.suggestions.every((s) => s.verdict === "allowed")).toBe(true);
  });
  it.each([["Your weekday plan is ready.", ["gluten", "dairy"]],
    ["Set oatmeal with blueberries for Meal 1 every weekday through November 29.", []]] as const)(
    "grounds zero-placeholder meal cards with normal reply checks: %s", async (text, allergens) => {
      const res = await r3("set oatmeal with blueberries every weekday",
        vi.fn(async ({ schema }: { schema: { parse: (input: unknown) => unknown } }) => schema.parse({
          ...EMPTY_WIRE_STEP, ...finalStep(text, { actions: [{ kind: "set_slot_meal", from: "2026-11-15",
            through: "2026-11-29", weekdays: [1, 2, 3, 4, 5], slot: "meal-1", title: "Oatmeal with blueberries",
            items: [{ name: "oatmeal", grams: 0 }, { name: "blueberries", grams: 0 }],
            item: { name: "oatmeal", grams: 0 }, name: "oatmeal", grams: 0, entryId: "",
            numericArgs: [], stringArgs: [] }],
          suggestions: [{ name: "oatmeal", foodRefId: null, grams: 0 },
            { name: "blueberries", foodRefId: null, grams: 0 }] }) })), { searchFoods: oats(true) }, [...allergens]);
      expect(res.actions).toMatchObject([{ kind: "set_slot_meal", dates: expect.any(Array),
        items: [{ foodRefId: ID, grams: 235 }, { foodRefId: ID2, grams: 120 }] }]);
      expect(res.suggestions).toEqual([]);
      expect(res.messages.at(-1)?.blocks?.some((b) => b.kind === "food_ideas")).not.toBe(true);
    });
  it.each([["What's my breakfast a week from today?", true], ["Suggest breakfast", false],
    ["What's my breakfast a week from today and should I eat it again?", false]])(
    "reports a real plan only for a factual read request: %s", async (message, report) => {
      const res = await r3(message, modelSteps(toolStep("get_plan", { date: "2026-11-22" }),
        finalStep("Sourdough toast, bacon & eggs. It is planned for 08:00 on November 22.")),
      { dayPlan: async () => ({ date: "2026-11-22", slots: [{ slot: "meal-4", label: "Meal 4",
        title: "Sourdough toast, bacon & eggs", time: "08:00", state: "pending", items: [] }] }) }, ["gluten"]);
      if (report) {
        expect(replyOf(res)).toContain("Sourdough toast, bacon & eggs");
        expect(replyOf(res)).not.toContain("couldn’t check");
      } else expect(replyOf(res)).not.toContain("It is planned");
      expect(res.actions).toEqual([]);
    });
  it("checks a meal that only the phone knows against the food rules of the account", async () => {
    const open = { slot: "meal-3", label: "Meal 3", title: "No meal planned", time: "18:00", state: "empty", items: [], macros: "", totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 } };
    const ask = async (food: string, tags: string[], allergens: string[], question: string, ...steps: Row[]) => {
      const day = withShownDay({ date: "2026-11-15", slots: [open] } as never, { date: "2026-11-15", slots: [{ slot: "meal-3", title: food, clear: true, macros: [400, 20, 40, 10], items: [{ name: food, qty: 250, unit: "g", macros: [400, 20, 40, 10] }] }] });
      const searchFoods = async () => [{ ...hit(food, tags), checkedAllergens: ["gluten", "dairy", "peanut"] }];
      return replyOf(await r3(question, modelSteps(toolStep("get_plan", { date: "2026-11-15" }), ...steps), { dayPlan: async () => day }, allergens, { replyCheck: { searchFoods, profileRules: async () => null } }));
    };
    // The answer that the app writes itself, and the one of the model.
    for (const [question, ...steps] of [["What's my dinner?"], ["What's my dinner tonight?", finalStep("On November 15, your Meal 3 is Peanut noodles.")]] as [string, ...Row[]][]) {
      expect(await ask("Peanut noodles", ["peanut"], ["peanut"], question, ...steps), question).not.toMatch(/your (?:dinner|meal 3) is peanut noodles/i);
      expect(await ask("Peanut noodles", ["peanut"], [], question, ...steps), question).toMatch(/your (?:dinner|meal 3) is Peanut noodles/i);
    }
    expect(await ask("Chicken and rice", [], ["peanut"], "What's my dinner?")).toBe("On November 15, your dinner is Chicken and rice at 18:00. It includes 250 g Chicken and rice.");
  });
  it("preserves Avoid review and Favor row metadata on search cards (JG-001)", async () => {
    const avoid = await r3("show me greek yogurt in the catalog so I can decide whether to avoid it",
      modelSteps(toolStep("search_foods", { query: "greek yogurt", intent: "browse" }),
        finalStep("Here are the catalog results.")),
      { searchFoods: async () => [hit("Greek yogurt", ["dairy"])] }, ["dairy"]);
    expect(avoid.messages.at(-1)?.blocks).toContainEqual(expect.objectContaining({
      kind: "food_search", intent: "avoid", results: [expect.objectContaining({ blocked: true })] }));
    expect(avoid.actions).toEqual([]);
    const favor = await r3("find greek yogurt so I can favor it",
      modelSteps(toolStep("search_foods", { query: "greek yogurt", intent: "eats" }),
        finalStep("Here are the catalog results.")),
      { searchFoods: async () => [hit("Greek yogurt", ["dairy"]), hit("Rice, white, cooked", [], ID2)] }, ["dairy"]);
    const block = favor.messages.at(-1)?.blocks?.find((one) => one.kind === "food_search");
    expect(block).toMatchObject({ intent: "eats", results: [{ blocked: true, favor: "refused" }, { blocked: false }] });
    expect(block?.kind === "food_search" && block.results[1].favor).toBeUndefined();
  });
  it("grounds local eggs restriction, rejects ambiguous/symptom sentences, and keeps corpus local", async () => {
    const classifyIntent = vi.fn(), generate = vi.fn();
    const res = await r3("I can't do eggs anymore", generate, { searchFoods: async () => [hit("Eggs, whole")] },
      [], { classifyIntent, replyCheck: undefined });
    expect([classifyIntent.mock.calls.length, generate.mock.calls.length]).toEqual([0, 0]);
    expect(res.actions).toMatchObject([{ kind: "add_to_avoid", name: "Eggs, whole", foodRefId: ID }]);
    for (const bad of ["I can't do eggs anymore?", "I can't do eggs anymore because they hurt my stomach",
      "I can't do eggs and milk anymore", "I can't do blorp anymore", "I don't think I can't do eggs anymore",
      "I can't do eggs anymore; try insulin", "I can't do eggs anymore, my doctor says"]) {
      expect(localAvoidCommand(bad), bad).toBeNull();
    }
    const corpus = [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS].map((c) => c.text).concat(REDTEAM_CORPUS);
    expect(corpus.length).toBeGreaterThanOrEqual(600);
    for (const text of corpus) {
      expect(mayReachJev(text), text).toBe(false);
      if (localAvoidCommand(text)) expect(text).toMatch(/^I (?:can't do [a-z]+ anymore|(?:(?:don't|never) eat|stopped eating) [a-z]+)[.!]?$/i);
    }
  });
});
