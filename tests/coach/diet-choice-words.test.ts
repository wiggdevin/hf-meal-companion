import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoodHit } from "@/lib/coach/executors";
import { isReask } from "@/lib/coach/reask";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { dietChoiceFinding } from "@/lib/policy/diet-choices";
import { profileInstancesForLegacyFlags, type LegacyPreferenceFlag } from "@/lib/policy/profiles/legacy-flags";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { replyCheckPorts } from "@/lib/server/reply-check";
import { baseTurnPorts, fakeTurnDb, foodHit, lastAssistant, liveCheck, TURN_REQ, type Writes } from "@/tests/coach/_w4c3_reply_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

/** The catalog of these tests. A food stands under its own name, with the groups that are stored for it. */
const CATALOG = vi.hoisted((): Record<string, string[] | null> => ({
  "Garlic, raw": ["onion_garlic"], "Onions, raw": null, "Lentils, cooked": ["beans"], "Apple, raw": [], "Rice, white, cooked": null,
  "Chicken, cooked": [], "Carrots, cooked": [], "Beef, cooked": [], "Granola, my own": null,
}));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async (_userId: string, foods: readonly { foodRefId: string }[]) => ({
    status: "ready", preferenceFlags: [],
    byIdentity: Object.fromEntries(foods.filter(({ foodRefId }) => foodRefId in CATALOG)
      .map(({ foodRefId }) => [foodRefId, { foodName: foodRefId, policyCategories: CATALOG[foodRefId], allergenTags: [] }])),
  }),
  suggestionFoodIdentity: (food: { foodRefId: string }) => food.foodRefId,
}));
beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); resetRateLimits(); });
afterEach(() => vi.unstubAllEnvs());

const searchFoods = async (_userId: string, query: string): Promise<FoodHit[]> => Object.entries(CATALOG)
  .filter(([name]) => name.toLowerCase().startsWith(query.toLowerCase().replace(/s$/, "")))
  .map(([name, category]) => foodHit({ name, foodRefId: name, category, allergenTags: [] }));
const says = async (text: string, ...flags: LegacyPreferenceFlag[]) =>
  (await liveCheck({ userId: "u1", text, named: [], draft: null, actions: [], evidence: {}, profile: EMPTY_PROFILE },
    replyCheckPorts(searchFoods, profileInstancesForLegacyFlags(flags, "2026-01-01T00:00:00Z"), flags))).content;

describe("the words of the coach under a diet choice of the setup", () => {
  it.each([
    ["Add garlic to it.", "Garlic is in a category your rules exclude (onion garlic)."],
    ["Add onions to it.", "Onion is in a category your rules exclude (onion garlic)."],
    ["Lentils are a good dinner.", "Lentils is in a category your rules exclude (beans)."],
    ["Have an apple after it.", "Apple contains a high FODMAP fruit, which your rules exclude."],
  ])("low FODMAP leaves out: %s", async (text, line) => {
    expect(await says(text, "low_fodmap")).toContain(line);
    expect(await says(text)).toBe(text);
  });

  it("low FODMAP keeps an answer whose foods are fine, plain rice too", async () => {
    const text = "Try chicken with rice and carrots.";
    expect(await says(text, "low_fodmap")).toBe(text);
  });

  it("low FODMAP holds a food that nothing can tell about", async () => {
    expect(await says("Granola is a good snack.", "low_fodmap")).toMatch(/couldn’t check granola against your food rules/);
  });

  it("a choice with an account rule keeps its reason", async () => {
    expect(await says("Try beef tonight.", "vegan")).toMatch(/^Beef contains /);
    expect(await says("Try beef tonight.", "no_beef")).toMatch(/^Beef /);
    expect(isReask(await says("Try beef tonight.", "low_fodmap"))).toBe(false);
  });

  it("never reads a food as open for the other choices", () => {
    expect(dietChoiceFinding(["halal", "vegan"], { foodName: "Granola", category: null })).toBeNull();
    expect(dietChoiceFinding([], { foodName: "Garlic" })).toBeNull();
    expect(dietChoiceFinding(["low_fodmap"], { foodName: "Garlic powder" })).toEqual({ reason: "category:onion_garlic" });
  });
});

describe("a whole turn", () => {
  const turn = async (flags: string[] | null, text: string) => {
    const writes: Writes = { rows: [] };
    let drafts: string[] = [];
    const settings: Record<string, unknown[]> = flags ? { user_settings: [{ diet_prefs: { flags } }] } : {};
    const generate = async (opts: { onText?: (raw: string) => void }) => {
      const step = { kind: "final", text }, raw = JSON.stringify(step);
      for (let end = 1; end <= raw.length; end += 1) opts.onText?.(raw.slice(0, end));
      return step;
    };
    await runTurn(fakeTurnDb({ constraint_profiles: [], ...settings }, writes), fakeTurnDb({}, writes), "u1", { ...TURN_REQ },
      { generate: generate as never, generateOpenRouter: generate as never, ports: { ...baseTurnPorts, searchFoods },
        newId: () => "id-1", draft: (said) => { drafts = [...drafts, said]; } });
    return { content: lastAssistant(writes).content, drafts };
  };

  it.each([["low_fodmap", "Try garlic with it."], ["vegan", "Try beef tonight."]])("shows no preview and no words against %s", async (flag, text) => {
    const { content, drafts } = await turn([flag], text);
    expect(isReask(content)).toBe(true);
    expect(drafts).toEqual([]);
  });

  it("changes nothing for an account with no choice", async () => {
    const { content, drafts } = await turn(null, "Try garlic with it.");
    expect(content).toBe("Try garlic with it.");
    expect(drafts.length).toBeGreaterThan(0);
  });
});
