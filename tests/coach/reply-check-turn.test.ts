import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isReask } from "@/lib/coach/reask";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { FoodHit } from "@/lib/coach/executors";
import { baseTurnPorts, fakeTurnDb, foodHit, lastAssistant, noRules, TURN_REQ, type Writes } from "./_w4c3_reply_harness";

const policyMock = vi.hoisted(() => ({ notices: [] as string[] }));
vi.mock("@/lib/server/coach-role-advice", async (original) => ({
  ...(await original<typeof import("@/lib/server/coach-role-advice")>()),
  applyGroundedActionPolicies: async (_a: unknown, _u: string, actions: unknown[]) => ({
    actions, logNotices: policyMock.notices, recipeRefusals: [] }),
}));
const { runTurn } = await import("@/tests/coach/fixtures/run-turn");
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); policyMock.notices = []; });
afterEach(() => vi.unstubAllEnvs());

const prof = (a: string) => [{ avoid_allergens: [a], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }];
const FISH = prof("fish"), GLUTEN = prof("gluten");
const salmon = foodHit({ foodRefId: "3f1b1a2c-0000-4000-8000-00000000001b", name: "Salmon, Atlantic, cooked",
  kcalPer100g: 200, allergenTags: ["fish"] });
const sourdough = foodHit({ foodRefId: "3f1b1a2c-0000-4000-8000-00000000001e", name: "Sourdough bread",
  kcalPer100g: 270, allergenTags: ["gluten"] });
const banana = foodHit({ foodRefId: "3f1b1a2c-0000-4000-8000-00000000001f", name: "Banana, raw", kcalPer100g: 89 });
const finalGen = (body: Record<string, unknown>) => vi.fn().mockResolvedValueOnce({ kind: "final", ...body });
const logAct = (slot: string, title: string, name: string, grams: number, at: string) =>
  ({ kind: "log_meal", date: "2026-09-11", slot, title, items: [{ name, grams }], at });
async function turn(o: { profiles?: unknown[]; text?: string; generate: ReturnType<typeof vi.fn>;
  ports?: Partial<typeof baseTurnPorts>; extra?: Record<string, unknown>; newId?: () => string }) {
  resetRateLimits();
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({ constraint_profiles: o.profiles ?? FISH }, writes), fakeTurnDb({}, writes), "u1",
    { ...TURN_REQ, ...(o.text ? { text: o.text } : {}) },
    { generate: o.generate as never, ports: { ...baseTurnPorts, ...o.ports }, now: () => 0,
      newId: o.newId ?? (() => "id-1"), ...o.extra });
  return lastAssistant(writes);
}

describe("runTurn — the live reply check (§6 row 5, §9 R7)", () => {
  it("starts reply check before verify settles, scans with log notices, and drops cards on re-ask", async () => {
    const events: string[] = [];
    const verifyReply = vi.fn(async () => {
      events.push("verify:start"); await new Promise((r) => setTimeout(r, 30)); events.push("verify:end"); return { flagged: false };
    });
    const r1 = await turn({ generate: finalGen({ text: "Try grilled salmon." }), extra: { verifyReply: verifyReply as never,
      replyCheck: { searchFoods: vi.fn(async () => { events.push("search"); return [salmon]; }), profileRules: noRules } } });
    expect([events.indexOf("search") >= 0, events.indexOf("search") < events.indexOf("verify:end"), isReask(r1.content)])
      .toEqual([true, true, true]);
    policyMock.notices = ["Off-plan: Smoked tofu."];
    const sf2 = vi.fn(async () => [salmon]);
    expect(isReask((await turn({ generate: finalGen({ text: "Try grilled salmon." }),
      extra: { replyCheck: { searchFoods: sf2 } } })).content)).toBe(true);
    expect(sf2).toHaveBeenCalledWith("u1", "salmon", expect.any(Number));
    const r3 = await turn({ ports: { searchFoods: async () => [salmon] }, generate: vi.fn()
      .mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: "salmon" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Try grilled salmon.", suggestions: [{ name: salmon.name, grams: 120 }] }) });
    expect([isReask(r3.content), r3.tool_calls.blocks.filter((b) => b.kind !== "dietary_profile_proposal"), r3.tool_calls.composed])
      .toEqual([true, [], []]);
  });

  it.each([
    ["show me salmon in the catalog so I can decide whether to avoid it", true],
    ["show me salmon so I can decide whether to avoid it", true],
    ["suggest salmon for dinner", false], ["show me dinner ideas from my eats list", false],
  ])("keeps only catalog review results alongside a policy warning: %s", async (text, keep) => {
    const row = await turn({ text, newId: () => "3f1b1a2c-0000-4000-8000-000000000081",
      ports: { searchFoods: async () => [{ ...salmon, catalogFoodRevisionId: 71 }] },
      generate: vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods",
        args: { query: "salmon", intent: "avoid" } }] }).mockResolvedValueOnce({ kind: "final", text: "Have some salmon with dinner." }) });
    expect([isReask(row.content), row.content.includes("fish"), row.content.includes("Have some")]).toEqual([true, true, false]);
    expect(row.tool_calls).toMatchObject({ actions: [], suggestions: [], composed: [] });
    expect(row.tool_calls.blocks).toEqual(keep ? [expect.objectContaining({ kind: "food_search", intent: "avoid",
      results: [expect.objectContaining({ foodRefId: salmon.foodRefId, name: salmon.name, blocked: true })] })] : []);
  });

  it("handles Eats quick replies, logged-food exemptions, ungrounded claims, and shopping beside clarification", async () => {
    const offer = await turn({ generate: finalGen({ text: "Here is an idea.",
      suggestions: [{ name: "watermelon", foodRefId: "3f1b1a2c-0000-4000-8000-00000000002c", grams: 150 }] }) });
    expect([isReask(offer.content), offer.content.includes("so I left it out. Add it to your Eats and it gets checked"),
      offer.tool_calls.composed]).toEqual([true, true, []]);
    expect(offer.tool_calls.blocks).toEqual([expect.objectContaining({ kind: "quick_replies",
      options: ["Add watermelon to Eats", "Suggest something else"] })]);
    const named = await turn({ generate: finalGen({ text: "Here is an idea.",
      suggestions: [{ name: "salmon", foodRefId: "3f1b1a2c-0000-4000-8000-00000000002d", grams: 150 }] }) });
    expect([named.content.includes("Eats"), named.tool_calls.blocks.filter((b) => b.kind === "quick_replies")]).toEqual([false, []]);
    const blocked = await turn({ generate: finalGen({ text: "Try grilled salmon." }), ports: { searchFoods: async () => [salmon] } });
    expect([isReask(blocked.content), blocked.content.includes("Eats"), blocked.tool_calls.blocks]).toEqual([true, false, []]);
    const granola = foodHit({ foodRefId: "3f1b1a2c-0000-4000-8000-00000000001c", name: "Granola bar", kcalPer100g: 450 });
    const snacks = foodHit({ foodRefId: "3f1b1a2c-0000-4000-8000-00000000001d", name: "Snack mix", kcalPer100g: 500 });
    const gs = async (_u: string, q: string) => /snack/i.test(q) ? [snacks] : [granola];
    const okLog = await turn({ text: "I had a granola bar as a snack", ports: { searchFoods: gs as never },
      extra: { replyCheck: { searchFoods: gs, profileRules: noRules } },
      generate: finalGen({ text: "Logged 1 granola bar, 40 g, as a snack.", suggestions: [{ name: "Granola bar", grams: 40 }],
        actions: [logAct("snack", "Granola bar", "Granola bar", 40, "15:00")] }) });
    expect([isReask(okLog.content), okLog.tool_calls.actions.length]).toEqual([false, 1]);
    for (const gh of [[], [sourdough]]) {
      const r = await turn({ profiles: GLUTEN, text: "what should I have for lunch", ports: { searchFoods: async () => gh },
        extra: { replyCheck: { searchFoods: async () => [sourdough], profileRules: noRules } },
        generate: finalGen({ text: "Try sourdough bread with lunch?",
          actions: [logAct("meal-2", "Sourdough bread", "sourdough bread", 60, "12:00")] }) });
      expect([isReask(r.content), r.tool_calls.actions]).toEqual([true, []]);
    }
    const withShop = (item: string | string[], hit: FoodHit | ((q: string) => FoodHit[])) => {
      const names = Array.isArray(item) ? item : [item], search = typeof hit === "function" ? hit : () => [hit];
      return turn({ profiles: GLUTEN, text: `I had mom's lasagna and add ${item} to my list`, ports: { searchFoods: async () => [] },
        extra: { replyCheck: { searchFoods: async (_u: string, q: string) => search(q), profileRules: noRules } },
        generate: finalGen({ text: `Logged your lasagna. Added ${names.join(" and ")} to your list.`,
          actions: [logAct("meal-2", "Lasagna", "mom's lasagna", 300, "12:00"), { kind: "add_to_shopping_list", names }] }) });
    };
    const bad = await withShop("sourdough bread", sourdough);
    expect([bad.tool_calls.actions.map((a) => a.kind).includes("add_to_shopping_list"),
      bad.content.includes("I did not add sourdough bread to your shopping list"), /ready/.test(bad.content)])
      .toEqual([false, true, false]);
    const part = await withShop(["banana", "sourdough bread"], (q) => q === "banana" ? [banana] : [sourdough]);
    expect([part.tool_calls.actions.find((a) => a.kind === "add_to_shopping_list")?.names,
      part.content.includes("I did not add sourdough bread to your shopping list"), part.content.includes("banana, sourdough")])
      .toEqual([["banana"], true, false]);
    const down = await withShop(["banana", "sourdough bread"], () => { throw new Error("catalog down"); });
    expect([down.tool_calls.actions.map((a) => a.kind).includes("add_to_shopping_list"),
      down.content.includes("I did not add banana, sourdough bread")]).toEqual([false, true]);
    const okShop = await withShop("banana", banana);
    expect([okShop.tool_calls.actions.map((a) => a.kind).includes("add_to_shopping_list"), okShop.content.includes("I did not add")])
      .toEqual([true, false]);
    const cardRow = await turn({ profiles: GLUTEN, text: "I had mom's lasagna",
      ports: { searchFoods: (async (_u: string, q: string) => /banana/i.test(q) ? [banana] : []) as never },
      extra: { replyCheck: { searchFoods: async () => [banana], profileRules: noRules } },
      generate: finalGen({ text: "Logged your lasagna. Try a mystery bar or a banana later.",
        suggestions: [{ name: "Mystery bar", foodRefId: "3f1b1a2c-0000-4000-8000-0000000000aa" }, { name: banana.name }],
        actions: [logAct("meal-2", "Lasagna", "mom's lasagna", 300, "12:00")] }) });
    expect(cardRow.tool_calls.suggestions.map((c) => c.name)).not.toContain("Mystery bar");
  });
});
