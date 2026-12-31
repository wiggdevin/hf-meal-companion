import { describe, expect, it, vi } from "vitest";
import { avoidedInText } from "@/lib/coach/avoid-words";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { allowedHit, liveCheck, noAvoid, noRules } from "./_w4c3_reply_harness";
import { basePorts, finalStep, makeDb, stubCoachEnv, uid } from "./_w4c3_turn_harness";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";

describe("the avoided foods in the words of an answer", () => {
  it.each<[string, string, string[]]>([
    ["Paella", "Why not paella?", ["paella"]], ["Halloumi, fried", "Grilled halloumi with rice.", ["halloumi"]],
    ["Halloumi, fried", "Fried halloumi, then more halloumi.", ["fried halloumi", "halloumi"]],
    ["Pop-Tarts", "One Pop Tart is fine.", ["pop tart"]], ["M&M's", "A few M&Ms after dinner.", ["m and ms"]], ["Açaí", "An acai bowl.", ["acai"]],
    ["Seed oils", "Cook it in seed oils.", ["seed oils"]], ["Medjool dates", "Two Medjool dates.", ["medjool dates"]], ["Satay (chicken)", "Satay tonight.", ["satay"]],
    ["Protein bar, chocolate", "**Protein bar** after training", ["protein bar"]], ["Sugar", "Add some sugar.", ["sugar"]],
    ["Feta cheese", "Add some feta.", ["feta"]], ["Cheese, cheddar", "Melt cheddar on it.", ["cheddar"]], ["Sauce, satay", "Rice with satay.", ["satay"]], ["Soup, gazpacho", "Cold gazpacho.", ["gazpacho"]],
    ["Alcoholic beverage, wine, table, red", "A glass of wine.", ["wine"]], ["Whey protein powder, vanilla", "A scoop of whey protein.", ["whey protein"]], ["Hot dogs", "Have a hotdog.", ["hotdog"]], ["Kimchi", "Add kim chi.", ["kim chi"]],
    ["Paella", "No problem, rice or paella works.", ["paella"]], ["Paella", "With no time to cook, take sushi or paella.", ["paella"]], ["Paella", "Without an oven, rice or paella is easiest.", ["paella"]],
    ["Paella", "No paella beats this one.", ["paella"]], ["Paella", "There is no reason to avoid paella.", ["paella"]], ["Paella", "Why avoid paella tonight?", ["paella"]], ["Paella", "You can stop avoiding paella.", ["paella"]],
    ["Paella", "I swapped the rice for paella.", ["paella"]], ["Paella", "I swapped the paella in for the rice.", ["paella"]], ["Paella", "Never swap paella for rice.", ["paella"]],
    ["Paella", "Paella and the satay are great and halloumi is on your Avoid list.", ["paella"]], ["Paella", "Paella and rice work since satay is on your Avoid list.", ["paella"]],
  ])("%s: %s", (name, text, said) => expect(avoidedInText(text, [name])).toEqual(said));
  it.each([
    ["Dairy", "Try a dairy-free bowl."], ["Gluten", "This gluten free wrap fits."], ["Sugar", "Your blood sugar stays steady."], ["Sugar", "It has no added sugar."], ["Sugar", "Your sugar intake is low."],
    ["Oil, palm", "Cook it in a little oil."], ["Bars (protein)", "Two bars of weight."], ["Paella", "No paella tonight."], ["Paella", "Have rice instead of paella."],
    ["Paella", "Paella and satay are on your Avoid list."], ["Satay", "Paella and satay are on your Avoid list."], ["Leftovers", "Your leftovers keep for two days."], ["", "Anything."],
    ["Dairy", "It has no gluten, dairy or soy."], ["Dairy", "It is free from gluten and dairy."], ["Dairy", "Free from nuts, gluten, and dairy."], ["Paella", "It is made without satay, halloumi or paella."], ["Paella", "This has no satay or paella."],
    ["Paella", "You don't eat paella, so here is rice."], ["Paella", "I won't suggest paella."], ["Paella", "That is why I left out the paella."], ["Paella", "Skip the paella."], ["Paella", "You had paella on Tuesday."], ["Paella", "You logged 350 g of paella."],
    ["Sugar", "Your blood sugar did not rise."], ["Ensure", "Eat 40 g to ensure you get there."], ["Boost", "It gives you a boost."], ["Peppers, jalapeno, raw", "Add red peppers."], ["Cream, sour, cultured", "Have cream of rice."], ["Squash, winter, butternut", "Grill summer squash."],
    ["Paella", "I swapped the paella for rice."], ["Soy sauce", "Replace soy sauce with coconut aminos."], ["Paella", "I took the paella out of your dinner."],
    ["Goat cheese", "Try goat curry."], ["Cottage cheese", "Try cottage pie."], ["Soy sauce", "Use soy milk."],
    ["Beans", "It can be an easy dinner."], ["Goat", "Go at your own pace."], ["Meat", "Join me at six."], ["Soup", "So up your protein a little."],
  ])("not %s: %s", (name, text) => expect(avoidedInText(text, [name])).toEqual([]));
  it("still finds one that a not turns round", () => {
    expect(avoidedInText("You can't go wrong without paella.", ["Paella"])).toEqual(["paella"]);
    expect(avoidedInText("Paella is not on your Avoid list.", ["Paella"])).toEqual(["paella"]);
    expect(avoidedInText("Halloumi is on your Avoid list, but paella is great.", ["Halloumi", "Paella"])).toEqual(["paella"]);
  });
});

const LONG = "Nice question. You had a long training day, so something warm with rice would help. A big plate of paella is great.";
it("holds a long answer back for an avoided food that no lookup reaches", async () => {
  const searchFoods = vi.fn(async (_user: string, query: string) => query.startsWith("rice") ? [allowedHit("Rice, white, cooked")] : []);
  const said = (avoided: string[] | null) => liveCheck({ userId: "u1", text: LONG, named: [], draft: null, actions: [], evidence: {}, profile: EMPTY_PROFILE, avoided } as never,
    { searchFoods, hasAvoidFoods: noAvoid, profileRules: noRules });
  expect((await said(null)).content).toBe(LONG); expect((await said(["Halloumi"])).content).toBe(LONG);
  expect((await said(["Paella"])).content).toMatch(/^Paella is on your Avoid list\./);
  expect(searchFoods.mock.calls.some(([, query]) => query.includes("paella"))).toBe(false);
});

describe("in a turn", () => {
  stubCoachEnv({}, () => { vi.stubGlobal("fetch", vi.fn()); }, () => { vi.unstubAllGlobals(); });
  it("compares the answer with the names on the Avoid list of the account", async () => {
    const list = (name: string) => makeDb({ user_food_prefs: [{ user_id: "u1", food_ref_id: uid("7"), status: "avoid" }],
      food_refs: [{ id: uid("7"), kind: "user", user_food_id: "f1", user_foods: { name } }] }).client;
    const ports = { ...basePorts(), searchFoods: async (_user: string, query: string) => query.startsWith("rice") ? [allowedHit("Rice, white, cooked")] : [] };
    const answer = async (name: string) => { const client = list(name);
      const turn = await runTurn(client, client, "u1", { threadId: null, messageId: uid("20"), text: "What can I have tonight?" } as never, { generate: (async () => finalStep(LONG)) as never, ports: ports as never, now: () => 0, newId: () => "id-1" });
      return (turn as unknown as { messages: { content: string }[] }).messages.at(-1)!.content; };
    expect(await answer("Halloumi")).toBe(LONG); expect(await answer("Paella")).toMatch(/^Paella is on your Avoid list\./);
  });
});
