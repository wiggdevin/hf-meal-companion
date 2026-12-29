// @vitest-environment jsdom
/** Client boundaries for recipe rule marks (wire parsing, 422 unchecked) and queued day edits (JA-012). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { getCatalogRecipe, searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import { acceptRecipePlan, previewRecipePlan, RecipeRulesUncheckedError } from "@/lib/recipe-plan-client";
import { RECIPE_WIRE_UNCHECKED, recipeRuleMarkFromWire, rulesUncheckedMark } from "@/lib/recipes/rule-mark-wire";
import type { RuleMark } from "@/lib/types";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { judgedRulesKey, RECIPE_RECHECK_MARK, shownRecipeRuleMark, UNJUDGED_RECIPE_RULES } from "@/lib/recipes/recipe-freshness";

const mocked = vi.hoisted(() => ({ allOps: vi.fn(), syncOnce: vi.fn() }));
vi.mock("@/lib/sync/idb", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/idb")>()), allOps: mocked.allOps }));
vi.mock("@/lib/sync/client", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/client")>()), syncOnce: mocked.syncOnce }));

const BLOCKED: RuleMark = { verdict: "blocked", reason: "Peanut sauce has peanut, which your rules exclude." };
const UNKNOWN: RuleMark = { verdict: "unknown", reason: "This recipe could not be checked against your current food rules." };
const UNCHECKED: RuleMark = { verdict: "unknown", reason: RECIPE_WIRE_UNCHECKED };
const DATE = "2026-12-13"; const dayOp = { entity: "plan_days", entity_id: DATE };
const ans = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
const prev = (d = "2026-10-05", s = "meal-1") => previewRecipePlan("r", d, s);
const failPrev = () => prev().catch((e: unknown) => e);
beforeEach(async () => { await resetTestAccount(); mocked.allOps.mockReset().mockResolvedValue([]);
  mocked.syncOnce.mockReset().mockResolvedValue({}); });
afterEach(() => { vi.unstubAllGlobals(); });

it("parses rule marks across clients, stamps judged rules keys, and maps 422 unchecked errors", async () => {
  expect([recipeRuleMarkFromWire({ ruleMark: BLOCKED }), recipeRuleMarkFromWire({ ruleMark: UNKNOWN }),
    recipeRuleMarkFromWire({ ruleMark: null }), recipeRuleMarkFromWire({}),
    rulesUncheckedMark(new Error("x")), rulesUncheckedMark(new RecipeRulesUncheckedError("m", UNKNOWN))])
    .toEqual([BLOCKED, UNKNOWN, null, UNCHECKED, null, UNKNOWN]);
  for (const bad of ["blocked", { verdict: "allowed", reason: "x" }, { verdict: "blocked", reason: "" }, 7]) {
    expect(recipeRuleMarkFromWire({ ruleMark: bad })).toEqual(UNCHECKED);
  }
  ans({ count: 5, limitations: [], rulesFingerprint: null, recipes: [{ recipeId: "a", ruleMark: BLOCKED },
    { recipeId: "b", ruleMark: UNKNOWN }, { recipeId: "c", ruleMark: null },
    { recipeId: "d", ruleMark: { verdict: "maybe" } }, { recipeId: "e" }] });
  const list = (await searchCatalogRecipes({ query: "" }, new AbortController().signal)).recipes;
  expect([list.map((r) => r.ruleMark), list.every((r) => r.ruleMarkRulesKey === UNJUDGED_RECIPE_RULES)])
    .toEqual([[BLOCKED, UNKNOWN, null, UNCHECKED, UNCHECKED], true]);

  ans({ count: 1, limitations: [], rulesFingerprint: "f", ruleFlags: ["vegan"], recipes: [{ recipeId: "a", ruleMark: null }] });
  const veganKey = foodRulesKey({ dietPrefs: { flags: ["vegan"] } });
  expect((await searchCatalogRecipes({ query: "" }, new AbortController().signal)).recipes[0].ruleMarkRulesKey).toBe(veganKey);
  ans({ recipeId: "a", ruleMark: null, ruleFlags: [] });
  expect((await getCatalogRecipe("a")).ruleMarkRulesKey).toBe(foodRulesKey({ dietPrefs: { flags: [] } }));
  ans({ recipeId: "a", ruleMark: UNKNOWN });
  expect([(await getCatalogRecipe("a")).ruleMarkRulesKey, judgedRulesKey({ ruleFlags: ["vegan"], rulesFingerprint: null }),
    judgedRulesKey({ ruleFlags: ["no_nuts"] })]).toEqual([UNJUDGED_RECIPE_RULES, UNJUDGED_RECIPE_RULES,
    judgedRulesKey({ ruleFlags: ["no_peanuts"] })]);
  for (const flag of [null, 7, "", "unknown_future_diet"]) {
    expect(judgedRulesKey({ ruleFlags: ["vegan", flag] })).toBe(UNJUDGED_RECIPE_RULES);
  }

  for (const [body, exp] of [[{ recipeId: "a", ruleMark: { verdict: "blocked", reason: 4 }, ruleFlags: [] }, UNCHECKED],
    [{ recipeId: "a", ruleMark: BLOCKED, ruleFlags: [] }, BLOCKED]] as const) {
    ans(body); expect((await getCatalogRecipe("a")).ruleMark).toEqual(exp);
  }
  for (const [body, exp] of [[{ previewId: "p", ruleMark: UNKNOWN, ruleFlags: [] }, UNKNOWN],
    [{ previewId: "p", ruleMark: "nope" }, UNCHECKED], [{ previewId: "p" }, UNCHECKED]] as const) {
    ans(body); expect((await prev()).ruleMark).toEqual(exp);
  }
  for (const [body, exp] of [[{ selection: { id: "s", ruleMark: BLOCKED }, ruleFlags: [] }, BLOCKED],
    [{ selection: { id: "s", ruleMark: null } }, null]] as const) {
    ans(body); expect((await acceptRecipePlan("r", "p", "q", false)).ruleMark).toEqual(exp);
  }

  ans({ error: "recipe_rules_unchecked", message: UNKNOWN.reason, ruleMark: UNKNOWN }, 422);
  const err = await failPrev();
  expect([err instanceof RecipeRulesUncheckedError, (err as Error).message, rulesUncheckedMark(err)])
    .toEqual([true, UNKNOWN.reason, UNKNOWN]);
  ans({ error: "recipe_rules_unchecked", message: "Rules could not be read.", ruleMark: { verdict: "x" } }, 422);
  expect(rulesUncheckedMark(await failPrev())).toEqual({ verdict: "unknown", reason: "Rules could not be read." });
  ans({ error: "recipe_ineligible", message: "This recipe needs a rule check." }, 422);
  const plain = await failPrev();
  expect([rulesUncheckedMark(plain), (plain as Error).message]).toEqual([null, "This recipe needs a rule check."]);
});

it("flushes queued edits for the target day before previewing (JA-012)", async () => {
  const send = vi.fn(async () => new Response(JSON.stringify({ previewId: "proof-1" }), { status: 200 }));
  vi.stubGlobal("fetch", send);
  mocked.allOps.mockResolvedValue([dayOp]);
  mocked.syncOnce.mockImplementation(async () => { expect(send).not.toHaveBeenCalled(); mocked.allOps.mockResolvedValue([]); });
  await prev(DATE, "meal-3"); expect([mocked.syncOnce.mock.calls.length, send.mock.calls.length]).toEqual([1, 1]);
  mocked.syncOnce.mockClear(); send.mockClear();
  mocked.allOps.mockResolvedValue([{ ...dayOp, entity_id: "2026-12-12" }, { entity: "water_log", entity_id: DATE }]);
  await prev(DATE, "meal-3"); expect([mocked.syncOnce.mock.calls.length, send.mock.calls.length]).toEqual([0, 1]);
  send.mockClear(); mocked.allOps.mockRejectedValue(new Error("IndexedDB is not available"));
  await prev(DATE, "meal-3"); expect(send).toHaveBeenCalledTimes(1);
  for (const [pass, passes] of [[async () => ({}), 2], [async () => { throw new Error("Failed to fetch"); }, 1]] as const) {
    mocked.syncOnce.mockReset().mockImplementation(pass); send.mockClear(); mocked.allOps.mockResolvedValue([dayOp]);
    await expect(prev(DATE, "meal-3")).rejects.toThrow(/last change to this day hasn’t saved yet/i);
    expect([mocked.syncOnce.mock.calls.length, send.mock.calls.length]).toEqual([passes, 0]);
  }
});

it("shows a block the server gave although it could not judge the diet choices", () => {
  const blocked = { verdict: "blocked" as const, reason: "has dairy, which your rules exclude." };
  const recipe = { ruleMark: blocked, ruleMarkRulesKey: UNJUDGED_RECIPE_RULES };
  expect(shownRecipeRuleMark(recipe, false, "phone-key")).toEqual(blocked);
  expect(shownRecipeRuleMark(recipe, true, "phone-key")).toBe(RECIPE_RECHECK_MARK);
  for (const ruleMark of [null, { verdict: "unknown" as const, reason: "x" }]) {
    expect(shownRecipeRuleMark({ ...recipe, ruleMark }, false, "phone-key")).toBe(RECIPE_RECHECK_MARK);
  }
});
