import { describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { generateStructured } from "@/lib/ai/adapter";
import { DELIMITER_CLOSE, DELIMITER_OPEN } from "@/lib/coach/envelope";
import { isReask } from "@/lib/coach/reask";
import { abortMessage, TURN_LIMITS } from "@/lib/coach/turn";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachAction } from "@/lib/coach/actions";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { allergenFacts } from "@/lib/coach/policy";
import {
  basePorts, CHEESE_REF, composedCard, finalStep, hasBlocked, lastCoachRow, makeDb, mapHit, modelSteps, msgWrites,
  noClassify, noVerify, policyChecks, promptOf, replayTables, replyOf, RESTRICTED, RICE_ALT_REF, RICE_REF, TEST_ID,
  toolStep, turnReq, uid, stubCoachEnv, type Row,
} from "./_w4c3_turn_harness";

const ports = basePorts();
const cheeseHit = { foodRefId: CHEESE_REF, name: "cheese", brand: null, kcalPer100g: 400, proteinPer100g: 20,
  carbsPer100g: 2, fatPer100g: 33, prefStatus: null, allergenTags: ["dairy"], category: [] };
const riceHit = (tags?: string[]) => ({ foodRefId: RICE_ALT_REF, name: "rice", brand: null, kcalPer100g: 130,
  proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3, prefStatus: "eats" as const, ...(tags ? { allergenTags: tags } : {}) });
const cheesePorts = () => basePorts({ searchFoods: async () => [{ foodRefId: CHEESE_REF, name: "cheese",
  brand: null, kcalPer100g: null, prefStatus: null, allergenTags: ["dairy"], category: null }] });
const cheeseAndRicePorts = (tags?: string[]) =>
  basePorts({ searchFoods: async (_u: string, name: string) => [name === "cheese" ? cheeseHit : riceHit(tags)] });
const onionPorts = () => basePorts({ searchFoods: async () => [mapHit(RICE_ALT_REF, { catalogFoodId: 8,
  revisionId: 80, description: "Onions, raw", prepState: "raw", policyCategories: ["onion_garlic"] },
{ category: "Vegetables and Vegetable Products", ingredients: [{ seq: 1, name: "onion", allergenTags: [] }] })] });
const run = (text: string, generate: unknown, opts: { tables?: Record<string, Row[]>; req?: Row; deps?: Row } = {}) => {
  const { client, writes } = makeDb(opts.tables, { spend: true });
  return runTurn(client, client, "u1", turnReq(text, opts.req), { generate: generate as never, ports,
    now: () => 0, newId: () => "id-1", ...opts.deps }).then((res) => ({ res, writes }));
};
const logMeal = (name: string, grams: number, slot = "meal-1") =>
  ({ kind: "log_meal", date: "2026-09-16", slot, items: [{ name, grams }] });
const riceLog = (slot = "meal-1") => logMeal("rice", 150, slot);
const eggLog = (slot = "meal-1", grams = 150) => logMeal("unicorn egg", grams, slot);
const moveAction = { actionId: "a-replay", kind: "move_slot", date: "2026-09-16", slot: "meal-3", time: "19:30", flagged: [] };
const CLAIM_BLOCKED = { verdict: "blocked", reason: "claim_without_action" };
const SEP16 = new Date("2026-09-16T18:00:00.000Z").getTime(), MODEL_PROV = { ai: true, source: "model", purpose: "coach" };
const emptySearch = { ports: basePorts({ searchFoods: async () => [] }) };
const noCheck = { classifyIntent: noClassify(), verifyReply: noVerify() };
const expectFailedNoWrite = (writes: { table: string }[]) => {
  expect(writes.filter((w) => w.table !== "coach_intent_events")).toEqual([]);
  expect(writes.filter((w) => w.table === "coach_intent_events")).toHaveLength(1);
};

describe("mapCatalogFoodHit and the label-completeness flag (§9 R1, finding #1)", () => {
  it("does not let a split label's first fragment read as a complete statement", () => {
    const mapped = mapHit(uid("f1"),
      { catalogFoodId: 12, revisionId: 120, description: "Trail mix bar", source: "fdc_branded" },
      { ingredients: [{ seq: 1, name: "sugar", allergenTags: [] }, { seq: 2, name: "wheat flour", allergenTags: [] }],
        ingredientsText: "Sugar, corn syrup, salt.", ingredientsTextIsLabel: false, nameOnlyAllergenHints: [] });
    expect(mapped.ingredientsTextIsLabel).toBe(false);
    const v = evaluatePolicy({ avoid_allergens: ["wheat"], avoid_food_ref_ids: [], banned_categories: [] },
      { foodRefId: mapped.foodRefId, allergenTags: mapped.allergenTags ?? null, ...allergenFacts(mapped),
        foodName: mapped.name, category: mapped.category ?? null, onEatsList: false, onAvoidList: false });
    expect(v.allergens?.find((f) => f.allergen === "wheat")?.text).not.toContain("No wheat listed on the label");
  });
});

describe("runTurn", () => {
  stubCoachEnv({}, undefined, () => vi.restoreAllMocks());
  it("does not create an empty thread on provider failure and can retry the same message", async () => {
    const { client, writes } = makeDb({}, { spend: true });
    const generate = vi.fn().mockRejectedValueOnce(new Error("provider unavailable"))
      .mockRejectedValueOnce(new Error("provider unavailable")).mockResolvedValueOnce(finalStep("Try rice."));
    const deps = { generate: generate as never, ports, now: () => 0, newId: () => "id-1" };
    await expect(runTurn(client, client, "u1", turnReq("what should I eat"), deps))
      .rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expectFailedNoWrite(writes);
    const res = await runTurn(client, client, "u1", turnReq("what should I eat"), deps);
    expect(res.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect([writes.filter((w) => w.table === "coach_threads" && "id" in w.row).length, msgWrites(writes).length])
      .toEqual([1, 2]);
  });
  it("says how long an open circuit can take and leaves existing threads untouched on failure", async () => {
    const err = new Error("circuit open for google: 5 failures in the last 10 minutes");
    const failure = await run("what should I eat", vi.fn().mockRejectedValue(err)).catch((e: unknown) => e);
    expect(failure).toMatchObject({ status: 503, code: "coach_unavailable" });
    expect((failure as Error).message).not.toMatch(/a minute/);
    expect((failure as Error).message).toMatch(/few minutes/);
    const { client, writes } = makeDb({ coach_threads: [{ id: "existing", kind: "chat" }] }, { spend: true });
    await expect(runTurn(client, client, "u1", turnReq("what should I eat", { threadId: "existing" }),
      { generate: vi.fn().mockRejectedValue(new Error("provider unavailable")) as never, ports }))
      .rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expectFailedNoWrite(writes);
  });
  it("returns the fixed deflection with zero model calls for a medical question", async () => {
    const generate = vi.fn();
    const { res } = await run("is my colitis getting worse", generate);
    expect(generate).not.toHaveBeenCalled();
    expect(res).toMatchObject({ deflected: true, model: { modelId: "" }, provenance: { ai: false, source: "app" } });
    expect([replyOf(res), res.messages.at(-1)!.provenance])
      .toEqual([MEDICAL_DEFLECTION, { ai: false, source: "app" }]);
  });
  it("does not title a new chat with a medical question it refused", async () => {
    const { writes } = await run("Should I stop my mesalamine?", vi.fn());
    expect(writes.filter((w) => w.table === "coach_threads").flatMap((w) => (w.row as Row).title ?? [])).toEqual(["Untitled chat"]);
    const fine = await run("what should I eat", modelSteps(finalStep("eat rice")));
    expect(fine.writes.filter((w) => w.table === "coach_threads").map((w) => (w.row as Row).title)).toContain("what should I eat");
  });
  it("does not show the model a medical question it refused earlier, nor the fixed reply", async () => {
    const generate = modelSteps(finalStep("eat rice")), question = "Should I stop my mesalamine?";
    const first = await run(question, vi.fn());
    const refused = msgWrites(first.writes).map((w, i): Row => ({ ...w.row, id: `r${i}`, thread_id: "t1", seq: 3 + i }));
    const said = (role: string, seq: number, content: string): Row => ({ id: `m${seq}`, thread_id: "t1", user_id: "u1", role, content, seq, tool_calls: [], deflected: false });
    await run("what should I eat", generate, { req: { threadId: "t1" }, tables: { coach_threads: [{ id: "t1", kind: "chat" }], coach_messages: [
      said("user", 1, "I like salmon"), said("assistant", 2, "Noted."), ...refused, said("user", 5, "And I like plums"), said("assistant", 6, "Plums it is.")] } });
    const prompt = promptOf(generate);
    for (const kept of ["I like salmon", "Noted.", "And I like plums", "Plums it is."]) expect(prompt).toContain(kept);
    expect(prompt).not.toContain("mesalamine"); expect(prompt).not.toContain(MEDICAL_DEFLECTION);
  });
  it("tells the coach the account's local date, not the server process's UTC one", async () => {
    vi.stubEnv("TZ", "UTC");
    const generate = modelSteps(finalStep("eat rice"));
    await run("what should I eat", generate, { req: { tz: "America/New_York" },
      deps: { now: () => new Date("2026-09-13T01:00:00.000Z").getTime() } });
    expect(promptOf(generate)).toContain("Today is 2026-09-12 (your local date).");
  });
  it("loops tool then final, and reports only registry tools in toolsUsed", async () => {
    const { res, writes } = await run("what should I eat", modelSteps(
      toolStep("get_day", { date: "2026-09-11" }), toolStep("set_targets"),
      finalStep("eat rice", { suggestions: [{ name: "rice", grams: 150 }] })));
    expect([res.toolsUsed, res.suggestions.map((s) => s.name), msgWrites(writes).length]).toEqual([["get_day"], ["rice"], 2]);
  });
  it("returns grounded actions, writes no log/plan rows, and persists pending sanity", async () => {
    const { res, writes } = await run("I ate 150 grams of rice for breakfast",
      modelSteps(finalStep("I logged breakfast.", { actions: [riceLog()] })), { deps: { newId: () => uid("d1") } });
    expect(res.actions).toMatchObject([{ kind: "log_meal", flagged: [],
      items: [{ name: "rice", grams: 150, foodRefId: RICE_REF, verdict: "unverified" }] }]);
    const assistant = lastCoachRow(writes) as { tool_calls: { actions: unknown[] } };
    expect([assistant.tool_calls.actions, writes.filter((w) => w.table === "log_entries" || w.table === "plan_days")])
      .toEqual([res.actions, []]);
    expect([res.provenance, res.messages.at(-1)!.provenance, res.messages.at(-1)!.actions])
      .toEqual([MODEL_PROV, MODEL_PROV, res.actions]);
    expect(assistant.tool_calls).toMatchObject({ provenance: MODEL_PROV });
    const sanity = vi.fn((_c: unknown, _u: string, _m: string, value: unknown) => {
      const toolCalls = value as { actions: CoachAction[] };
      return { toolCalls, actions: toolCalls.actions, settled: new Promise<typeof toolCalls>(() => undefined) };
    });
    const pending = await run("I ate 150 grams of rice for breakfast",
      modelSteps(finalStep("Logging breakfast.", { actions: [riceLog()] })), { deps: { sanity, newId: () => uid("d1") } });
    expect((lastCoachRow(pending.writes).tool_calls as { actions: CoachAction[] }).actions[0])
      .toMatchObject({ kind: "log_meal", items: [{ sanity: { status: "pending", warnings: [] } }] });
  });
  it("keeps a grounded action even when Jev would flag the matching reply", async () => {
    const generate = vi.fn().mockResolvedValue(finalStep("Logged your lunch", { actions: [riceLog("meal-2")] }));
    const verifyReply = vi.fn().mockResolvedValue({ flagged: true, p: 0.95 });
    const { res } = await run("I ate 150 grams of rice for lunch", generate,
      { deps: { verifyReply, now: () => SEP16, newId: () => uid("d1") } });
    expect(replyOf(res)).toBe("Logged your lunch Not verified: rice (your food rules could not be checked).");
    expect(res.actions).toMatchObject([{ kind: "log_meal", slot: "meal-2" }]);
    expect(generate).toHaveBeenCalledOnce();
    expect(verifyReply).not.toHaveBeenCalled();
  });
  it("retries one action claim with no actions and returns the retry's grounded action", async () => {
    const generate = modelSteps(finalStep("Logged 150g rice for meal 1."),
      finalStep("Logged 150g rice for meal 1.", { actions: [riceLog()] }));
    const { res } = await run("I ate 150 grams of rice for breakfast", generate, { deps: { now: () => SEP16 } });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(res.actions).toMatchObject([{ kind: "log_meal", slot: "meal-1" }]);
    const retry = promptOf(generate, 1), corrective = retry.slice(retry.lastIndexOf("\n\n") + 2);
    expect(corrective).toContain("Your reply claimed an action but `actions` was empty");
    expect(corrective).toContain("reply again with the same final and the action in `actions`");
    expect(corrective).not.toContain(DELIMITER_OPEN);
    expect(corrective).not.toContain(DELIMITER_CLOSE);
  });
  it.each(["wall_clock", "max_tool_calls"])("keeps the %s abort after requesting a claim correction", async (reason) => {
    const { res, writes } = await run("I ate 150 grams of rice for breakfast",
      modelSteps(finalStep("Logged 150g rice for meal 1."), { kind: "abort", reason }));
    expect(replyOf(res)).toBe(abortMessage(reason));
    expect(policyChecks(writes)).not.toContainEqual(CLAIM_BLOCKED);
  });
  it.each([
    ["uses grounding clarifications from the corrective retry without a claim policy flag",
      "I ate a 150 gram unicorn egg for breakfast",
      [finalStep("Logged 150g unicorn egg for meal 1."),
        finalStep("Logged 150g unicorn egg for meal 1.", { actions: [eggLog()] })],
      emptySearch, 'I could not find "unicorn egg" — what should I log it as?', false],
    ["keeps a non-claiming final from the corrective retry without a claim policy flag",
      "I ate rice for breakfast", [finalStep("Logged breakfast."), finalStep("How much rice did you eat?")],
      {}, "How much rice did you eat?", false],
    ["replaces a repeated empty action claim and records the policy check",
      "I ate 150 grams of rice for breakfast",
      [finalStep("Logged 150g rice for meal 1."), finalStep("Logged 150g rice for meal 1.")],
      {}, "I have not logged that yet. Tell me the amounts once more and I will.", true],
  ])("%s", async (_n, text, list, deps, content, blocked) => {
    const { res, writes } = await run(text, modelSteps(...list), { deps });
    expect([res.actions, replyOf(res)]).toEqual([[], content]);
    if (blocked) expect(policyChecks(writes)).toContainEqual(CLAIM_BLOCKED);
    else expect(policyChecks(writes)).not.toContainEqual(CLAIM_BLOCKED);
  });
  it("does not retry a plain final answer with no action claim", async () => {
    const generate = vi.fn().mockResolvedValue(finalStep("Your meal 1 target is ready."));
    const { res } = await run("What is my meal 1 target?", generate);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(replyOf(res)).toBe("Your meal 1 target is ready.");
  });
  it("grounds a live catalog-shaped hit with its revision and per-100 g macros", async () => {
    const mapped = mapHit(uid("1b"), { catalogFoodId: 7, revisionId: 70, description: "Chicken breast",
      prepState: "cooked", score: 0.95, prefStatus: "eats", kcalPer100g: 165,
      per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
      portions: [{ id: null, label: "100 g", grams: 100, kcal: 165 }] },
    { category: "poultry", kcalPer100g: 165, simplePer100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
      per100g: { energy_kcal: { amount: 165, unit: "kcal" }, protein: { amount: 31, unit: "g" },
        carbohydrate: { amount: 0, unit: "g" }, fat_total: { amount: 3.6, unit: "g" } },
      servingPortions: [{ id: null, label: "100 g", grams: 100, kcal: 165 }],
      ingredientsText: null, ingredientsTextIsLabel: true, nameOnlyAllergenHints: [] });
    const { res } = await run("I ate 170 grams of chicken",
      modelSteps(finalStep("Logged breakfast: chicken.", { actions: [logMeal("chicken", 170)] })),
      { deps: { now: () => SEP16, newId: () => uid("d3"), ports: basePorts({ searchFoods: async () => [mapped] }) } });
    expect(res.actions[0]).toMatchObject({ kind: "log_meal",
      items: [{ catalogFoodRevisionId: 70, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 }] });
  });
  it("handles dropped unicorn-egg confirmations, already-asked questions, and mixed batches", async () => {
    const d1 = await run("I ate a 150 gram unicorn egg", modelSteps(finalStep("Logged breakfast: unicorn egg.",
      { actions: [eggLog()] })), { deps: { ...emptySearch, newId: () => uid("d2") } });
    expect([d1.res.actions, replyOf(d1.res)]).toEqual([[], 'I could not find "unicorn egg" — what should I log it as?']);
    const d2 = await run("I ate a 150 gram unicorn egg", modelSteps(finalStep("What should I log the unicorn egg as?",
      { actions: [eggLog()] })), { deps: { ...emptySearch, newId: () => uid("d4") } });
    expect([d2.res.actions, replyOf(d2.res)]).toEqual([[], "What should I log the unicorn egg as?"]);
    const mixed = await run("I ate both", modelSteps(finalStep("Logged both meals.",
      { actions: [riceLog("meal-1"), eggLog("meal-2", 100)] })),
    { deps: { ports: basePorts({ searchFoods: async (_u: string, n: string) => n === "rice" ? ports.searchFoods() : [] }) } });
    expect(mixed.res.actions).toHaveLength(1);
    expect(replyOf(mixed.res)).toContain("I have the other item ready.");
    expect(replyOf(mixed.res)).toContain('I could not find "unicorn egg"');
    expect(replyOf(mixed.res)).not.toContain("Logged both meals");
  });
  it("refuses blocked plan writes, all-refused recipes, and adds no pick_suggestion chip", async () => {
    const plan = await run("make meal 2 cheese and rice", modelSteps(finalStep("Meal 2 is now cheese and rice.",
      { actions: [{ kind: "set_slot_meal", date: "2026-09-16", slot: "meal-2", title: "Cheese and rice",
        items: [{ name: "cheese", grams: 30 }, { name: "rice", grams: 100 }] }] })),
    { tables: RESTRICTED, deps: { ...noCheck, ports: cheeseAndRicePorts() } });
    expect(plan.res.actions).toEqual([]);
    expect(replyOf(plan.res)).toContain("I didn't put cheese in your plan");
    const rec = await run("save cheese and rice as Dinner", modelSteps(finalStep("Save this as Dinner?",
      { actions: [{ kind: "save_recipe", name: "Dinner", items: [{ name: "cheese", grams: 30 }, { name: "rice", grams: 100 }] }] })),
    { tables: RESTRICTED, deps: { ...noCheck, ports: cheeseAndRicePorts() } });
    const refusals = ["Skipped cheese: not verified as human food.",
      "Cannot verify rice: check the label for gluten — marked Not verified."];
    expect([replyOf(rec.res), rec.res.actions]).toEqual([refusals.join(" "), []]);
    expect(lastCoachRow(rec.writes).tool_calls).toMatchObject({ actions: [], recipeRefusals: refusals });
    const chip = await run("save cheese as Dinner", modelSteps(finalStep("Saved Dinner.",
      { actions: [{ kind: "save_recipe", name: "Dinner", items: [{ name: "cheese", grams: 30 }] }],
        suggestions: [{ name: "rice", grams: 100 }] })),
    { tables: RESTRICTED, deps: { ...noCheck, logEntryExists: async () => true, ports: cheeseAndRicePorts([]) } });
    expect(replyOf(chip.res)).toMatch(/Skipped cheese/);
    expect((chip.res.messages.at(-1)?.blocks ?? [])
      .some((b) => b.kind === "next_action_chip" && b.action === "pick_suggestion")).toBe(false);
  });
  it("policy-filters an injected compose result into refusals with no ideas or composed card", async () => {
    const meal: ComposedMeal = { wish: "cheese dinner", slot: null, flagged: ["cheese"], fitsTarget: false,
      items: [{ name: "cheese", foodRefId: CHEESE_REF, catalogFoodRevisionId: 1, grams: 100, kcalPer100g: 400,
        proteinPer100g: 20, carbsPer100g: 2, fatPer100g: 33,
        macros: { kcal: 400, protein: 20, carbs: 2, fat: 33 }, verdict: "blocked" }],
      totals: { kcal: 400, protein: 20, carbs: 2, fat: 33 }, target: { kcal: 500, protein: 35, carbs: 45, fat: 18 } };
    const { res, writes } = await run("make me a cheese dinner", modelSteps(
      toolStep("compose_meal", { wish: "cheese dinner" }), finalStep("I could not compose that meal.")),
    { deps: { ...noCheck, ports: basePorts({ compose: async () => meal }) } });
    expect(res.composed).toEqual([]);
    expect((lastCoachRow(writes).tool_calls as { calls: { result?: unknown }[] }).calls[0]?.result)
      .toMatchObject({ ideas: [], refusals: ["Skipped cheese: not verified as human food."] });
  });
  it("logs a usual serving when the model could not judge the amount", async () => {
    const { res } = await run("I ate rice", modelSteps(finalStep("I logged 100 g rice for breakfast. Tell me if it was more.",
      { actions: [{ kind: "log_meal", slot: "meal-1", title: "Rice", items: [{ name: "rice", grams: 0 }] }] })),
    { deps: { ...noCheck, ports: basePorts({ searchFoods: async () => [riceHit()] }) } });
    expect(res.actions[0]).toMatchObject({ kind: "log_meal", items: [{ name: "rice", grams: 150 }] });
    expect(replyOf(res)).toMatch(/^Logged 150 g rice\. Tell me if it was more\./);
  });
  it("keeps the log of a food on Avoid when the reply names no grams", async () => {
    const searched: string[] = [];
    const { res } = await run("I had rice for lunch with my sister", modelSteps(finalStep("Logged 100 g rice. Your sister had a nice walk today.",
      { actions: [{ kind: "log_meal", slot: "meal-1", title: "Rice", items: [{ name: "rice", grams: 0 }] }] })),
    { deps: { ...noCheck, ports: basePorts({ searchFoods: async (_u: string, name: string) => { searched.push(name); return name === "rice" ? [{ ...riceHit(), prefStatus: "avoid" }] : []; } }) } });
    expect(res.actions[0]).toMatchObject({ kind: "log_meal", items: [{ name: "rice", grams: 150, verdict: "blocked" }] });
    expect(replyOf(res)).toMatch(/^Logged 150 g rice\. Your sister had a nice walk today\. Off-plan: rice\./);
    // The reply is checked once, not again for the new sentence.
    expect(searched).toContain("sister");
    expect(searched.filter((name, i) => name !== "rice" && searched.indexOf(name) < i)).toEqual([]);
  });
  it("returns 503 on a log_meal it cannot read, clears actions on policy abort, and defaults omitted date", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run("I ate rice", modelSteps(finalStep("Logged breakfast.",
      { actions: [{ kind: "log_meal", slot: "meal-1", at: "9am", items: [{ name: "rice", grams: 150 }] }] }))))
      .rejects.toMatchObject({ status: 503, code: "coach_unavailable" });
    expect(logged).toHaveBeenCalled();
    const moved = await run("move dinner", modelSteps(finalStep("Moved dinner.",
      { actions: [{ kind: "move_slot", slot: "meal-3", time: "19:30" }] })), { deps: { now: () => SEP16 } });
    expect(moved.res.actions[0]).toMatchObject({ kind: "move_slot", date: "2026-09-16" });
    const aborted = await run("move dinner and add cheese", modelSteps(
      toolStep("search_foods", { query: "cheese" }), finalStep("Cheese is ready.",
        { actions: [{ kind: "move_slot", date: "2026-09-16", slot: "meal-3", time: "19:30" }] })),
    { tables: RESTRICTED, deps: { ports: cheesePorts() } });
    expect([isReask(replyOf(aborted.res)), aborted.res.actions]).toEqual([true, []]);
    expect(lastCoachRow(aborted.writes).tool_calls).toMatchObject({ actions: [] });
  });
  it("returns all five suggestion cards and preserves them on thread replay", async () => {
    const cards = Array.from({ length: 5 }, (_, i) => composedCard(i + 1));
    const { res: first, writes } = await run("give me five meal options", modelSteps(
      toolStep("suggest_options", { kind: "meal", count: 5 }), finalStep("Here are five options.")),
    { deps: { ...noCheck, ports: basePorts({ suggest: async () => cards }) } });
    expect(first.composed).toEqual(cards);
    const replayGenerate = vi.fn();
    const { res: replay } = await run("give me five meal options", replayGenerate,
      { tables: { coach_threads: [{ id: "id-1", kind: "chat" }], coach_messages: msgWrites(writes).map((w) => w.row) },
        deps: { newId: () => "id-2" } });
    expect([replay.composed, replay.provenance]).toEqual([cards, MODEL_PROV]);
    expect(replayGenerate).not.toHaveBeenCalled();
  });
  it("runs a once-per-turn tool once and stops bad-argument calls after two attempts", async () => {
    const suggest = vi.fn(async () => [composedCard(1)]);
    const { res } = await run("six dinner recipes", modelSteps(
      { kind: "tool", calls: [{ name: "suggest_options", args: { kind: "meal", count: 3 } },
        { name: "suggest_options", args: { kind: "meal", count: 3 } }] },
      toolStep("suggest_options", { kind: "meal", count: 2 }), finalStep("Here is one option.")),
    { deps: { ...noCheck, ports: basePorts({ suggest }) } });
    expect([suggest.mock.calls.length, replyOf(res)]).toEqual([1, "Here is one option."]);
    const bad = modelSteps(...Array(4).fill(toolStep("draft_log_entry")), finalStep("How many grams of yams?"));
    await run("log yams", bad, { deps: noCheck });
    expect(JSON.stringify(bad.mock.calls.at(-1))).toContain("already called draft_log_entry");
  });
  it.each([
    ["replays the grounded actions persisted on the assistant message", "move dinner", "Moved dinner.",
      { calls: [], actions: [moveAction] }, (r: Awaited<ReturnType<typeof runTurn>>) => expect(r.actions).toEqual([moveAction])],
    ["normalises a legacy single composed card to a one-element replay array", "make a meal", "Here it is.",
      { calls: [], actions: [], suggestions: [], composed: composedCard(1) },
      (r: Awaited<ReturnType<typeof runTurn>>) => expect(r.composed).toEqual([composedCard(1)])],
    ["replays no actions from an old assistant row without an actions key", "hello", "Hello.", [],
      (r: Awaited<ReturnType<typeof runTurn>>) => expect(r.actions).toEqual([])],
    ["drops malformed stored actions while replaying valid ones", "move dinner", "Moved dinner.",
      { calls: [], actions: [moveAction, { ...moveAction, actionId: 42, time: "whenever" }] },
      (r: Awaited<ReturnType<typeof runTurn>>) => expect(r.actions).toEqual([moveAction])],
  ])("%s", async (_n, text, reply, toolCalls, check) => {
    const generate = vi.fn();
    const { res } = await run(text, generate, { tables: replayTables("thread-1", TEST_ID, text, reply, toolCalls) });
    expect(generate).not.toHaveBeenCalled();
    check(res);
  });
  it("records the refused out-of-registry call in coach_messages.tool_calls", async () => {
    const { writes } = await run("lower my protein", modelSteps(toolStep("set_targets"), finalStep("no")));
    expect(JSON.stringify(lastCoachRow(writes).tool_calls)).toContain("unknown_tool: set_targets");
  });
  it("blocks flagged suggestions, free text, and draft items using this turn's search evidence", async () => {
    for (const [text, query, mkPorts, step, re, mustContain] of [
      ["can I have cheese", "cheese", cheesePorts,
        finalStep("cheese on the side", { suggestions: [{ name: "cheese", grams: 30 }] }), /^allergen:dairy/, "dairy"],
      ["can I have raw onion", "onion", onionPorts,
        finalStep("raw onion works", { suggestions: [{ name: "Onions, raw", grams: 50 }] }), /^category:onion_garlic$/, null],
      ["can I have cheese", "cheese", cheesePorts,
        finalStep("Cheese is a solid snack.", { suggestions: [] }), /^allergen:dairy/, null],
    ] as const) {
      const { res, writes } = await run(text, modelSteps(toolStep("search_foods", { query }), step),
        { tables: RESTRICTED, deps: { ports: mkPorts() } });
      expect(isReask(replyOf(res)), text).toBe(true);
      expect(replyOf(res)).not.toContain(step.text);
      if (mustContain) expect(replyOf(res)).toContain(mustContain);
      expect([res.suggestions, res.actions, hasBlocked(writes, re)]).toEqual([[], [], true]);
    }
    const d = await run("log some cheese", modelSteps(toolStep("search_foods", { query: "cheese" }),
      toolStep("draft_log_entry", { slot: "meal-2", items: [{ name: "cheese", grams: 30 }] }),
      finalStep("not today", { suggestions: [] })), { tables: RESTRICTED, deps: { ports: cheesePorts() } });
    expect([d.res.draft, hasBlocked(d.writes, /^allergen:dairy/)]).toEqual([null, true]);
  });
  it("404s an unowned threadId before the model runs, and keeps an owned one", async () => {
    const g1 = vi.fn(), threadId = uid("ee"), g2 = modelSteps(finalStep("eat rice", { suggestions: [] }));
    expect(await run("what should I eat", g1, { req: { threadId: uid("ff") } }).catch((e) => e))
      .toMatchObject({ status: 404, code: "not_found" });
    const { res } = await run("what should I eat", g2,
      { tables: { coach_threads: [{ id: threadId, kind: "chat" }] }, req: { threadId } });
    expect([g1.mock.calls.length, res.threadId, g2.mock.calls.length]).toEqual([0, threadId, 1]);
  });
  it("aborts at the tool-call cap or wall-clock budget with readable messages", async () => {
    const g = vi.fn().mockResolvedValue(toolStep("get_day", { date: "2026-09-11" }));
    expect(replyOf((await run("what should I eat", g)).res)).toContain("pin that one down");
    expect(g).toHaveBeenCalledTimes(TURN_LIMITS.maxToolCalls + 1);
    const hung = await run("can I have a cheeseburger for meal 2",
      vi.fn(() => new Promise<never>(() => {})), { deps: { wallClockMs: 20 } });
    expect(replyOf(hung.res)).toContain("took too long");
  });
  it.each([
    ["conditions", { conditions: ["ulcerative colitis"], notes: null,
      avoid_allergens: ["gluten", "dairy", "apple"], banned_categories: ["simple_sugars"] }],
    ["non-empty notes and no conditions", { conditions: [], notes: "flares on high-fiber days",
      avoid_allergens: [], banned_categories: [] }],
  ])("returns 503 nous_unconfirmed when her profile carries %s, and never calls the adapter", async (_k, row) => {
    vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "");
    const generate = vi.fn(), { client, writes } = makeDb(
      { constraint_profiles: [{ rev: 1, avoid_food_ref_ids: [], custom_rules: [], ...row }] }, { spend: true });
    await expect(runTurn(client, client, "u1", turnReq("what should I eat"),
      { generate: generate as never, ports, now: () => 0, newId: () => "id-1" }))
      .rejects.toMatchObject({ status: 503, code: "nous_unconfirmed" });
    expect([generate.mock.calls.length, writes]).toEqual([0, []]);
  });
  it("wires the default latestEstimate port to the real expenditure_estimates table when no ports are injected", async () => {
    const { client } = makeDb({ expenditure_estimates: [{ local_date: "2026-09-10", status: "steady",
      tdee_kcal: 2400, weight_trend_kg: -0.2, intake_completeness: 1, qualified_days: 21,
      weigh_in_count: 5, confidence: 0.9, reason: "ok", engine_version: 1 }] }, { spend: true });
    const generate = modelSteps(toolStep("get_expenditure_status"), finalStep("you're at 2400", { suggestions: [] }));
    await runTurn(client, client, "u1", turnReq("what's my expenditure"),
      { generate: generate as never, now: () => 0, newId: () => "id-1" });
    expect(promptOf(generate, 1)).toContain('"status":"steady"');
    expect(promptOf(generate, 1)).toContain("2400");
  });
  async function getTargetsPayload(tables: Record<string, Row[]>) {
    const generate = modelSteps(toolStep("get_targets"), finalStep("Your targets are available."));
    const { client } = makeDb(tables, { spend: true });
    await runTurn(client, client, "u1", turnReq("what are my targets"), { generate: generate as never });
    return JSON.parse(promptOf(generate, 1).split("tool: get_targets\n")[1].split("\n")[0]) as
      { id: string; resolved: { training: { protein: number }; rest: { protein: number } } } | null;
  }
  it("get_targets supplies the authored active profile or null when no revision is effective", async () => {
    const t = await getTargetsPayload({ target_profiles: [{ id: "authored-target", mode: "grams",
      kcal_train: 2200, kcal_rest: 1800, protein_g: 125, fat_g: 80, carb_g: 200,
      kcal_min: 1650, protein_g_min: 125, fat_g_min: 50, carb_g_min: 0 }], user_settings: [] });
    expect([t?.id, t?.resolved.training.protein, t?.resolved.rest.protein]).toEqual(["authored-target", 125, 125]);
    expect(await getTargetsPayload({ user_settings: [{}], target_profiles: [] })).toBeNull();
  });
});

describe("coach provider attempt budget", () => {
  stubCoachEnv({}, () => vi.useFakeTimers(), () => vi.useRealTimers());
  it("keeps a 10 s response alive, and aborts stalled attempts inside the 30 s budget", async () => {
    const { client } = makeDb({}, { spend: true });
    const callHealthy = vi.fn((_m, _p, _s, _t, signal?: AbortSignal) =>
      new Promise<{ text: string; inputTokens: number; outputTokens: number }>((resolve, reject) => {
        const timer = setTimeout(() => resolve({
          text: JSON.stringify(finalStep("Try rice.")), inputTokens: 1, outputTokens: 1 }), 10_000);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer); reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        }, { once: true });
      }));
    let reply: Awaited<ReturnType<typeof runTurn>> | undefined;
    const p1 = runTurn(client, client, "slow-healthy", turnReq("what should I eat"),
      { ports, generate: (a) => generateStructured(a, { callGemini: callHealthy }) }).then((v) => { reply = v; });
    await vi.advanceTimersByTimeAsync(10_001);
    expect([reply && replyOf(reply), callHealthy.mock.calls.length]).toEqual(["Try rice.", 1]);
    await p1;
    const signals: AbortSignal[] = [];
    const callStall = vi.fn((_m, _p, _s, _t, s?: AbortSignal) => { signals.push(s!); return new Promise<never>(() => {}); });
    let outcome: "reply" | "failure" | null = null, failure: unknown;
    reply = undefined;
    const p2 = runTurn(client, client, "stalled", turnReq("what should I eat"),
      { ports, generate: (a) => generateStructured(a, { callGemini: callStall }) })
      .then((v) => { reply = v; outcome = "reply"; }).catch((e) => { failure = e; outcome = "failure"; });
    await vi.advanceTimersByTimeAsync(30_500);
    expect(outcome).not.toBeNull();
    if (outcome === "failure") expect(failure).toMatchObject({ status: 503, code: "coach_unavailable" });
    else expect(reply && replyOf(reply)).toMatch(/took too long/i);
    expect(callStall.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(callStall.mock.calls.at(-1)?.[0]).not.toBe(callStall.mock.calls[0][0]);
    expect(signals.slice(0, 2).every((s) => s.aborted)).toBe(true);
    await p2;
  });
});

describe("coach output token limit", () => {
  stubCoachEnv();
  const capped = (user: string, pick: (n: number) => string) => {
    const { client, writes } = makeDb({}, { spend: true }), caps: (number | undefined)[] = [];
    const callGemini = vi.fn(async (_m, _p, _s, cap?: number) => {
      caps.push(cap); return { text: pick(caps.length), inputTokens: 1, outputTokens: 1 };
    });
    return runTurn(client, client, user, turnReq("please help with a snack"),
      { ports, generate: (args) => generateStructured(args, { callGemini, sleep: async () => {} }) })
      .then((res) => ({ res, caps, writes }), (err: unknown) => ({ err, caps, writes }));
  };
  it("caps attempts, retries a truncated reply, and never saves partial JSON", async () => {
    const ok = await capped("truncated-then-ok", (n) =>
      n === 1 ? '{"kind":"final","text":"unfinished' : JSON.stringify(finalStep("Your reply is ready.")));
    expect([ok.caps, "res" in ok && replyOf(ok.res)])
      .toEqual([[TURN_LIMITS.maxOutputTokens, TURN_LIMITS.maxOutputTokens], "Your reply is ready."]);
    expect(JSON.stringify(msgWrites(ok.writes))).not.toContain("unfinished");
    const bad = await capped("always-truncated", () => '{"kind":"final","text":"unfinished');
    expect("err" in bad && bad.err).toMatchObject({ status: 503, code: "coach_unavailable" });
    expect([bad.caps, msgWrites(bad.writes)]).toEqual([Array(3).fill(TURN_LIMITS.maxOutputTokens), []]);
  });
});
