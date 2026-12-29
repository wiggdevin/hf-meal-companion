import { describe, expect, it, vi } from "vitest";
import { candidatePhrases } from "@/lib/coach/reply-mentions";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { FoodHit } from "@/lib/coach/executors";
import { allowedHit, foodHit, liveCheck, noAvoid, noRules, refId } from "./_w4c3_reply_harness";

const DAIRY = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
const dairy = (name: string, id: number) => foodHit({ name, foodRefId: refId(id), allergenTags: ["dairy"], checkedAllergens: ["dairy"] });
const FOODS: [RegExp, FoodHit][] = [
  [/^oat milk/, allowedHit("Oat milk", { foodRefId: refId(1) })], [/peanut butter/, allowedHit("Peanut butter", { foodRefId: refId(2) })], [/oats/, allowedHit("Oats", { foodRefId: refId(3) })],
  [/goat milk/, dairy("Goat milk", 4)], [/milk/, dairy("Milk, whole", 5)], [/butter/, dairy("Butter", 6)],
];
/** The whole answer check, for an account whose rules leave dairy out. */
async function check(text: string, foods = FOODS) {
  const searchFoods = vi.fn(async (_user: string, query: string) => foods.filter(([words]) => words.test(query)).slice(0, 1).map(([, hit]) => hit));
  const got = await liveCheck({ userId: "u1", text, named: [], draft: null, actions: [], evidence: {}, profile: DAIRY }, { searchFoods, hasAvoidFoods: noAvoid, profileRules: noRules });
  return { content: got.content, held: got.replaced?.held?.map((h) => [h.name, h.reason]) };
}

describe("a food that is named after a dairy food and has none", () => {
  it("is not taken for milk or butter", async () => {
    for (const text of ["Oat milk is a good swap.", "Use oat milk in it.", "Peanut butter goes well with it.", "Swap it for oat milk and peanut butter."])
      expect(await check(text)).toEqual({ content: text, held: undefined });
  });

  it("still has to pass by itself", async () => {
    const got = await check("Use oat milk in it.", FOODS.slice(1));
    expect(got.held?.map(([name]) => name)).toEqual(["oat milk"]);
    expect(got.content).not.toContain("Milk has dairy");
  });

  it("does not hide the milk or butter that stands next to it", async () => {
    for (const [text, food] of [["Use milk in it.", "milk"], ["Use oat milk, or milk.", "milk"], ["Have oats, milk and berries.", "milk"], ["Have goat milk.", "goat milk"], ["Peanut butter, then butter.", "butter"]] as const)
      expect([text, (await check(text)).held?.some(([name, reason]) => name === food && reason === "allergen:dairy")]).toEqual([text, true]);
  });

  it("does not hide a food on the Avoid list that is the first part of the name", async () => {
    const avoided = (name: string, id: number) => foodHit({ name, foodRefId: refId(id), prefStatus: "avoid" });
    const foods: typeof FOODS = [FOODS[0], FOODS[1], [/^peanuts?$/, avoided("Peanuts", 7)], [/^oats?$/, avoided("Oats", 8)], ...FOODS.slice(3)];
    for (const [text, food] of [["Have peanut butter on it.", "peanut"], ["Have oat milk in it.", "oat"]] as const)
      expect([text, (await check(text, foods)).held]).toEqual([text, [[food, "avoid_list"]]]);
  });

  it("does not hide a food on the Avoid list whose name ends in such a name", async () => {
    const foods: typeof FOODS = [[/^chocolate oat milk/, foodHit({ name: "Chocolate oat milk", foodRefId: refId(9), prefStatus: "avoid" })], ...FOODS];
    expect((await check("Chocolate oat milk.", foods)).held).toContainEqual(["chocolate oat milk", "avoid_list"]);
  });

  it("does not read two lines of a list as one name", async () => {
    for (const [text, food] of [["Have:\nOat\nMilk", "milk"], ["Have:\nPeanut\nButter", "butter"]] as const)
      expect([text, (await check(text)).held?.some(([name, reason]) => name === food && reason === "allergen:dairy")]).toEqual([text, true]);
  });

  it("does not take another food for it when the name goes on", async () => {
    for (const [text, food] of [["Have peanut butter fudge.", "butter"], ["Have a peanut butter cup.", "butter"], ["Have oat milk kefir.", "milk"], ["Have peanut butter  fudge.", "butter"], ["Have oat milk\tkefir.", "milk"]] as const)
      expect([text, (await check(text)).held?.some(([name, reason]) => name === food && reason === "allergen:dairy")]).toEqual([text, true]);
  });

  it("does not hide a dairy word that an alternative shares with the name", async () => {
    for (const [text, food] of [
      ["Try cow or oat milk.", "milk"], ["Use regular or almond milk in it.", "milk"], ["Use dairy or oat milk.", "milk"], ["Use salted or peanut butter.", "butter"],
      ["Use cow's or oat milk.", "milk"], ["Use 2% or oat milk.", "milk"], ["Use goat or oat milk.", "milk"], ["Use chocolate or oat milk.", "milk"],
      ["Use dairy, oat or soy milk.", "milk"], ["Use cow or unsweetened oat milk.", "milk"], ["Use cow/oat milk.", "milk"], ["Use cow & oat milk.", "milk"],
      ["Use cow or your favourite oat milk.", "milk"], ["Use oat milk or regular.", "milk"], ["Use oat milk or dairy, as you like.", "milk"], ["Use peanut butter and/or salted.", "butter"],
    ] as const)
      expect([text, (await check(text)).held?.some(([name, reason]) => name === food && reason === "allergen:dairy")]).toEqual([text, true]);
  });

  it("passes the whole sentences it knows, alone or one after the other", async () => {
    for (const text of ["Oat milk is a good swap.", "Try oat milk", "Have peanut butter on it!", "Add oat milk and peanut butter.", "Swap it for oat milk.\nPeanut butter goes well with it."])
      expect(await check(text)).toEqual({ content: text, held: undefined });
  });

  it("looks up milk and butter in any other wording, as before", () => {
    const names = new Set(["oat milk", "peanut butter"]);
    const known = [
      ["milk", "Use oat milk in it"], ["milk", "Oat milk is a good swap"], ["milk", "Swap it for oat milk"], ["milk", "Try oat milk"],
      ["butter", "Peanut butter goes well with it"], ["butter", "Have peanut butter on it"],
    ];
    const after = [
      " or the regular kind.", ", or regular.", " (or dairy).", " or 2%.", " or chocolate.", " or grass-fed.", " instead of the usual.", " and the normal one too.",
      ". Or the regular kind.", ". The regular kind works too.", ". Whole is fine.", ". Dairy works as well.", ". Your usual is fine.", ", whichever you like.", "? Either is fine.", ". Same with cow's.",
    ];
    const before = ["Cow and ", "Dairy, or ", "Regular or ", "Whole is fine. ", "Use 2% or "];
    const table = known.flatMap(([word, text]) => [
      ...after.map((tail) => [word, `${text}${tail}`]),
      ...before.map((head) => [word, `${head}${text[0].toLowerCase()}${text.slice(1)}.`]),
    ]);
    expect(table.length).toBeGreaterThanOrEqual(60);
    for (const [word, text] of table) expect([text, candidatePhrases(text, names).includes(word)]).toEqual([text, true]);
  });

  it("holds an offer of the dairy kind", async () => {
    for (const [text, food] of [
      ["Try oat milk or the regular kind.", "milk"], ["Use oat milk, or regular.", "milk"], ["Use oat milk (or dairy).", "milk"], ["Use oat milk or 2%.", "milk"],
      ["Use peanut butter or grass-fed.", "butter"], ["Use cow and unsweetened oat milk.", "milk"], ["Use oat milk. The regular kind works too.", "milk"], ["Use oat milk. Whole is fine.", "milk"],
    ] as const)
      expect([text, (await check(text)).held?.some(([name, reason]) => name === food && reason === "allergen:dairy")]).toEqual([text, true]);
  });

  it("does not push a later milk past the number of words it looks up", async () => {
    const got = await check("Oat milk is optional. Blend gently. Chill thoroughly. Ingredients: soy, milk.", [[/^soy milk/, allowedHit("Soy milk", { foodRefId: refId(12) })], ...FOODS]);
    expect(got.held?.map(([name]) => name)).toContain("milk");
  });

  it("leaves the first word to be looked up", () => {
    const names = new Set(["oat milk", "goat milk"]);
    expect(candidatePhrases("Use oat milk in it.", names)).not.toContain("milk");
    expect(candidatePhrases("Use oat milk in it.", names)).toContain("oat");
    expect(candidatePhrases("Use goat milk in it.", names)).toContain("milk");
  });
});
