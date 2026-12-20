import { describe, expect, it } from "vitest";
import { wishTerms } from "@/lib/coach/compose";
import { parseOccasionPhrase } from "@/lib/meals/occasion-phrase";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import type { FoodHit } from "@/lib/coach/executors";
import { OPEN_PROFILE, REF, chicken, eatsHit, namesOf, rice, runCompose as baseCompose } from "./_w4c1_compose";

const paneer = eatsHit("p1", "Paneer", [18, 3, 20]);
const yogurt = eatsHit("y1", "Greek yogurt, plain, nonfat", [10, 3.6, 0.4]);
const carrots = eatsHit("c2", "Carrots, cooked", [0.8, 8, 0.2]);
const oats = eatsHit("o1", "Oats, rolled", [13, 68, 6.5]);
const apple = eatsHit("a1", "Apple", [0.3, 14, 0.2]);
const pb = eatsHit("pb1", "Peanut butter", [25, 20, 50]);
const tuna = eatsHit("t1", "Tuna, canned in water", [25, 0, 1]);
const banana = eatsHit("b1", "Banana", [1.1, 23, 0.3]);
const eggs = eatsHit("e1", "Eggs, whole, cooked", [12.6, 0.7, 9.5]);
const salmon = eatsHit("s2", "Salmon, Atlantic, cooked", [22, 0, 12]);
const avoidedShrimp: FoodHit = { ...eatsHit("sh1", "Shrimp", [24, 0, 0.3]), prefStatus: "avoid" };
const runCompose = (wish: string, by: Record<string, FoodHit[]>, opts: Parameters<typeof baseCompose>[2] = {}) =>
  baseCompose(wish, by, { profile: OPEN_PROFILE, eats: [], ...opts });

describe("acceptance 1: O4 regression cases, through the real composeMeal", () => {
  it("paneer anchors a main plate, yogurt pairs with carrots/oats, and apple+PB stays snack-only", async () => {
    const p = await runCompose("paneer with rice", { paneer: [paneer], rice: [rice] });
    expect(p.incomplete).toBeUndefined();
    expect(namesOf(p)).toEqual(expect.arrayContaining(["Paneer", "Rice, white, cooked"]));
    expect(p.items.find((i) => i.name === "Paneer")?.part).toBe("anchor");

    const yc = await runCompose("yogurt with carrots",
      { yogurt: [yogurt], carrots: [carrots], "Oats, rolled": [oats] }, { eats: ["Oats, rolled"] });
    expect(yc.incomplete).toBeUndefined();
    expect(namesOf(yc)).toEqual(expect.arrayContaining(["Greek yogurt, plain, nonfat", "Carrots, cooked"]));

    const yo = await runCompose("yogurt with oats", { yogurt: [yogurt], oats: [oats] });
    expect(yo.incomplete).toBeUndefined();
    expect(namesOf(yo)).toEqual(expect.arrayContaining(["Greek yogurt, plain, nonfat", "Oats, rolled"]));

    const ap = await runCompose("apple with peanut butter", { apple: [apple], peanut: [pb], butter: [pb] },
      { target: { kcal: 300, protein: 10, carbs: 30, fat: 12 } });
    expect(ap.incomplete).toBeUndefined();
    expect(namesOf(ap)).toEqual(expect.arrayContaining(["Apple", "Peanut butter"]));
    expect(ap.items.every((i) => i.part !== "anchor")).toBe(true);

    const apDinner = await runCompose("apple with peanut butter for dinner", { apple: [apple], peanut: [pb], butter: [pb] });
    expect(apDinner.mealType === "dinner" || apDinner.incomplete !== undefined).toBe(true);
    expect(apDinner.incomplete).toBeDefined();
  });

  it("catalog twins: the marked row wins over an unmarked twin", async () => {
    const marked = eatsHit("ch2", "Chicken breast, roasted", [31, 0, 3.6]);
    const twin: FoodHit = { ...eatsHit("ch3", "Chicken breast, roasted", [30, 0, 4]), prefStatus: null };
    const meal = await runCompose("chicken with rice", { chicken: [twin, marked], rice: [rice] }, { eats: ["Chicken breast, roasted"] });
    expect(meal.items.find((i) => i.name === "Chicken breast, roasted")?.foodRefId).toBe(marked.foodRefId);
  });

  it.each([
    ["a 10:30 slot clock reads as lunch", "chicken with rice", { chicken: [chicken], rice: [rice] },
      { slot: "meal-2", slotClock: "10:30" }, "lunch"],
    ["'for brunch' reads as breakfast", "eggs with oats for brunch", { eggs: [eggs], oats: [oats] }, {}, "breakfast"],
    ["'salmon at lunch' sets the occasion", "salmon with rice at lunch", { salmon: [salmon], rice: [rice] }, {}, "lunch"],
    ["'for a late dinner' names dinner", "chicken and rice for a late dinner", { chicken: [chicken], rice: [rice] }, {}, "dinner"],
  ] as const)("%s", async (_label, wish, by, opts, mealType) => {
    const meal = await runCompose(wish, Object.fromEntries(Object.entries(by).map(([k, v]) => [k, [...v]])), opts);
    expect([meal.mealType, meal.incomplete]).toEqual([mealType, undefined]);
  });

  it("sizes cooked oatmeal to its bowl band, handles incomplete/clashing/short plates, and fills pool anchor", async () => {
    const cooked = eatsHit("oatm1", "Oatmeal, cooked", [2.5, 12, 1.5]);
    const oatMeal = await runCompose("eggs with oatmeal", { eggs: [eggs], oatmeal: [cooked] }, { slot: "meal-1", slotClock: "07:30" });
    expect([oatMeal.mealType, oatMeal.incomplete]).toEqual(["breakfast", undefined]);
    const oatGrams = oatMeal.items.find((i) => i.name === "Oatmeal, cooked")?.grams ?? 0;
    expect(oatGrams).toBeGreaterThanOrEqual(96);
    expect(oatGrams).toBeLessThanOrEqual(350);

    const soloRice = await runCompose("rice", { rice: [rice] });
    expect(soloRice.incomplete?.reason).toMatch(/protein fits yet/);
    expect(namesOf(soloRice)).toEqual(["Rice, white, cooked"]);

    const clash = await runCompose("tuna with banana", { tuna: [tuna], banana: [banana] });
    expect(clash.incomplete?.reason).toMatch(/Tuna and Banana don't go together/);

    const short = await runCompose("chicken with rice", { chicken: [chicken], rice: [rice] },
      { target: { kcal: 500, protein: 400, carbs: 50, fat: 15 } });
    expect([short.incomplete, short.fitsTarget]).toEqual([undefined, false]);
    expect(short.fitNote).toMatch(/protein/i);

    const filled = await runCompose("rice",
      { rice: [rice], chicken: [chicken], "Chicken breast, roasted": [chicken] }, { eats: ["Chicken breast, roasted"] });
    expect(filled.incomplete).toBeUndefined();
    expect(namesOf(filled)).toEqual(expect.arrayContaining(["Rice, white, cooked", "Chicken breast, roasted"]));
    expect(filled.items.find((i) => i.part === "anchor")?.name).toBe("Chicken breast, roasted");

    const empty = await runCompose("breakfast", {});
    expect([empty.items, empty.fitsTarget]).toEqual([[], false]);
  });
});

describe("acceptance 2-4 and OD26", () => {
  it("keeps incoherent combinations unsized, preserves null nutrition, and swaps or marks blocked foods", async () => {
    const clash = await runCompose("tuna with banana", { tuna: [tuna], banana: [banana] });
    expect(clash.incomplete).toBeDefined();
    expect([clash.fitsTarget, clash.fitNote, namesOf(clash).sort()]).toEqual([false, null, ["Banana", "Tuna, canned in water"]]);
    expect(clash.items.every((i) => i.grams === 0)).toBe(true);

    const blank: FoodHit = { foodRefId: REF("y9"), name: "Mystery yogurt", brand: null, prefStatus: "eats",
      kcalPer100g: null, proteinPer100g: null, carbsPer100g: null, fatPer100g: null,
      catalogFoodRevisionId: null, allergenTags: [], category: null };
    const unk = await runCompose("chicken with mystery yogurt", { chicken: [chicken], mystery: [blank], yogurt: [blank] });
    expect(unk.incomplete).toBeUndefined();
    expect(unk.items.find((i) => i.name === "Mystery yogurt")).toMatchObject({
      kcalPer100g: null, proteinPer100g: null, carbsPer100g: null, fatPer100g: null,
    });

    const kept = await runCompose("shrimp with rice", { shrimp: [avoidedShrimp], rice: [rice] });
    expect(kept.items.find((i) => i.name === "Shrimp")?.verdict).toBe("blocked");
    expect(kept.items.find((i) => i.name === "Shrimp")?.insteadOf).toBeUndefined();

    const safe = eatsHit("sh2", "Shrimp, wild-caught", [24, 0, 0.3]);
    const swapped = await runCompose("shrimp with rice", { shrimp: [avoidedShrimp, safe], rice: [rice] });
    expect(namesOf(swapped)).not.toContain("Shrimp");
    expect(swapped.items.find((i) => i.name === "Shrimp, wild-caught")).toMatchObject({ insteadOf: "Shrimp" });
    expect(swapped.items.find((i) => i.name === "Shrimp, wild-caught")?.verdict).not.toBe("blocked");
  });

  it("checks pinned foods outside the pool against the real constraint profile", async () => {
    const meal = await runCompose("yogurt with oats", { yogurt: [yogurt], oats: [oats] }, { profile: TEST_PROFILE });
    expect(meal.items.find((i) => i.name === "Greek yogurt, plain, nonfat")?.verdict).toBe("blocked");
  });

  it("strips occasion phrase before the four-term cap and names leftOut foods (OD26)", async () => {
    expect(wishTerms("chicken chicken rice beans avocado salsa onion")).toEqual(["chicken", "rice", "beans", "avocado"]);
    const phrase = parseOccasionPhrase("salmon rice for a nice late dinner");
    expect([phrase.occasion, wishTerms(phrase.rest)]).toEqual(["dinner", ["salmon", "rice"]]);
    const long = await runCompose("salmon rice for a nice late dinner", { salmon: [salmon], rice: [rice] });
    expect(long.mealType).toBe("dinner");
    expect(namesOf(long)).toEqual(expect.arrayContaining(["Salmon, Atlantic, cooked", "Rice, white, cooked"]));

    expect((await runCompose("chicken rice apple banana yogurt",
      { chicken: [chicken], rice: [rice], apple: [apple], banana: [banana] })).leftOut).toEqual([{ term: "yogurt", why: "over_limit" }]);
    expect((await runCompose("chicken with zzzfood", { chicken: [chicken] })).leftOut).toEqual([{ term: "zzzfood", why: "not_found" }]);
    expect((await runCompose("paneer with rice", { paneer: [paneer], rice: [rice] })).leftOut).toBeUndefined();
    expect((await runCompose("chicken rice apple banana yogurt zzzfood",
      { chicken: [chicken], rice: [rice] }, { anchorProtein: "chicken" })).leftOut).toBeUndefined();
  });
});
