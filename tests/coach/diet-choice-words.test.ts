import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { highFodmapIn, highFodmapName } from "@/lib/coach/diet-words";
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
  "Dates, medjool": [], "Cherries, sweet, raw": [], "Cherry tomatoes, raw": [], "Tomatoes, raw": [], "Plums, raw": [], "Vinegar, cider": [], "Cucumber, raw": [], "Basil, fresh": [],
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
const checked = (text: string, actions: CoachAction[], flags: LegacyPreferenceFlag[]) =>
  liveCheck({ userId: "u1", text, named: [], draft: null, actions, evidence: {}, profile: EMPTY_PROFILE },
    replyCheckPorts(searchFoods, profileInstancesForLegacyFlags(flags, "2026-01-01T00:00:00Z"), flags));
const says = async (text: string, ...flags: LegacyPreferenceFlag[]) => (await checked(text, [], flags)).content;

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

  it.each([
    "Your log is up to date.", "Pick a start date for the plan.", "What date did you start?", "Your Apple Watch shows 8,000 steps today.",
    "Connect Apple Health in Settings.", "Cherry tomatoes with cucumber.", "Plum tomatoes with basil.",
  ])("low FODMAP keeps words that only sound like a food: %s", async (text) => {
    expect(await says(text, "low_fodmap")).toBe(text);
  });

  it.each([
    ["Sprinkle chives on top.", "Chives"], ["Top it with scallions.", "Scallions"], ["Dates are a quick carb.", "Dates"], ["Try three-bean chili.", "Bean"],
    ["Cook the rice, add cucumber, carrots and basil, stir gently, taste it, then finish with chopped shallots.", "Shallots"],
  ])("low FODMAP finds a food that no lookup finds: %s", async (text, name) => {
    expect(await says(text, "low_fodmap")).toMatch(new RegExp(`^${name} (?:is in a category|contains a high FODMAP fruit)`));
  });

  it("names the fruit, and not the watch or the tomato beside it", async () => {
    expect(await says("Wear your Apple Watch and have cherries after it.", "low_fodmap")).toMatch(/^Cherr(?:y|ies) contains? a high FODMAP fruit/);
    expect(await says("Wear your Apple Watch and have cherries after it.", "low_fodmap")).not.toMatch(/apple/i);
  });

  it.each([["mango chutney", false], ["garlic naan", false], ["chickpea flour", false], ["carrots", true]])("low FODMAP reads the name on a shopping line: %s", async (name, kept) => {
    const text = `I added ${name} to your shopping list.`;
    const actions = [{ kind: "add_to_shopping_list", actionId: "3f1b1a2c-0000-4000-8000-0000000000aa", names: [name] }] as CoachAction[];
    const { content, actions: left } = await checked(text, actions, ["low_fodmap"]);
    expect([isReask(content), left.length]).toEqual(kept ? [false, 1] : [true, 0]);
    expect((await checked(text, actions, [])).actions).toHaveLength(1);
  });

  it.each([["Which race dates do you have?", true], ["Do you wear an Apple Watch?", true], ["Is your log up to date?", true], ["Do you like garlic?", false], ["Which do you like, dates or rice?", false]])("low FODMAP keeps a card whose words only sound like a food: %s", async (question, kept) => {
    const said = [question, "Yes", "No"], text = said.join("\n"), card = { said, choices: said.slice(1), joined: [], planned: [], avoided: [] };
    const { content } = await liveCheck({ userId: "u1", text, named: [], draft: null, actions: [], evidence: {}, profile: EMPTY_PROFILE, card },
      { ...replyCheckPorts(searchFoods, profileInstancesForLegacyFlags(["low_fodmap"], "2026-01-01T00:00:00Z"), ["low_fodmap"]), hasAvoidFoods: async () => false });
    expect(content === text).toBe(kept);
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

describe("the high FODMAP foods in a text", () => {
  const read = (text: string) => highFodmapIn(text).map(({ name }) => name);
  it.each<[string, string[]]>([
    ["cherry or plum tomatoes with an apple", ["apple"]], ["Have beans instead of coffee.", ["beans"]], ["- Coffee\n- Beans\n- Rice", ["beans"]],
    ["Coffee with black beans.", ["beans"]], ["Green beans, bean sprouts and coffee beans", []], ["garlic-free sauce", []], ["refried beans", ["beans"]],
    ["Have a date before the run, and a date bar after it.", ["date"]], ["Which dates work for you?", []], ["Your race dates are set.", []],
    ["Ramp up slowly. Your resting pulse is 60. Do 30 squat pulses.", []], ["Pulses like lentils", ["pulses", "lentils"]],
    ["That is the cherry on top!", []], ["dried apricots and a pineapple", ["dried apricots"]], ["split pea soup", ["split pea"]],
  ])("%s", (text, names) => expect(read(text)).toEqual(names));

  it.each(["These dates have no meals yet.", "Your dates have changed.", "Those dates have a plan already.", "Skip the date if it does not work.", "Try a date in March.", "Close your Apple rings.", "Apple rings closed!", "Put the dates in your calendar.", "Those dates look good.", "Your dates are set.", "Send me the dates and I will plan the week.", "The dates in your plan changed.", "I need the dates of your trip.", "Do you have the dates of your trip?", "Dates and times are in your log.",
    "Add the date to your log.", "Add a date for the race and I will plan back from it.", "Do those dates work for you?", "Your Apple rings are closed.", "Apple's Health app holds your steps.", "Cherry-pick the days that work for you.",
    "Add calf raise pulses.", "Hold it, then 10 pulses at the top.", "Do pulses for 30 seconds."])("no food in: %s", (text) => expect(read(text)).toEqual([]));
  it.each(["The dates are high in sugar.", "Those dates are a sweet snack.", "These dates have 18 g of sugar.", "Put the dates in the blender.", "Dried apple rings.", "Apple rings are a sweet snack.", "Skip the date and have berries.", "Dates work well as a quick carb.", "Try a date before training.", "Blend a date into the shake.", "Snack on a date with peanut butter.", "One date has 18 g of carbs.", "Eat dates for the race.", "Chop the dates.", "Soak the dates overnight.",
    "The dates add sweetness.", "Have the dates with yogurt.", "Pulses for lunch are cheap.", "Pulses at lunch keep you full.", "An apple's skin has fiber."])("a food in: %s", (text) => expect(read(text)).toHaveLength(1));

  it("reads a name", () => {
    for (const name of ["red lentils", "onion powder", "apple cider", "three bean salad", "refried beans"]) expect(highFodmapName(name)).toBeTruthy();
    for (const name of ["apple cider vinegar", "Tomatoes, cherry", "green beans", "soybean oil", "rice"]) expect(highFodmapName(name)).toBeNull();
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
