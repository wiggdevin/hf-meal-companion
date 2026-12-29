import { describe, expect, it } from "vitest";
import type { CoachAction, CoachActionInput } from "@/lib/coach/actions";
import { withLoggedAmounts } from "@/lib/server/coach-turn/logged-amounts";
import { startReplyScan } from "@/lib/server/reply-check";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";

type Item = { name: string; grams?: number };
const log = (...items: Item[]) => ({ kind: "log_meal", date: "2026-09-16", slot: "meal-1", items });
/** The reply about foods that the model logged without grams, and that were logged with these. */
const reply = (text: string, ...items: Item[]) =>
  withLoggedAmounts(text, [log(...items.map(({ name }) => ({ name })))] as CoachActionInput[], [log(...items)] as unknown as CoachAction[]);
const RICE = { name: "rice", grams: 150 }, EGGS = { name: "eggs", grams: 100 };

describe("what a reply says about a log that came without amounts", () => {
  it.each([
    ["Logged 1 egg, 50 g, at 09:00. Tell me if it was more.", EGGS, "Logged 100 g eggs. Tell me if it was more."],
    ["I added 200 g rice to your log.", RICE, "Logged 150 g rice."],
    ["Logged rice. That was 600 kcal.", RICE, "Logged rice. That was 600 kcal. Logged 150 g rice."],
    ["Logged rice. Your rice was 350 kcal today.", RICE, "Logged rice. Logged 150 g rice."],
    ["About 600 kcal for the rice. Logged rice.", RICE, "Logged 150 g rice. Logged rice."],
    ["Logged rice (about 600 kcal) and moved dinner to 19:30.", RICE, "Logged 150 g rice."],
    ["Nice. 200 g rice it is.\nLogged 260 kcal.\nDrink some water.", RICE, "Nice. Logged 150 g rice.\nDrink some water."],
  ])("takes the place of a sentence about the log with a figure: %s", (text, item, want) => { expect(reply(text, item)).toBe(want); });

  it.each([
    ["Logged it.", "Logged it. Logged 150 g rice."],
    ["You have 900 kcal left today.", "You have 900 kcal left today. Logged 150 g rice."],
    ["I planned 300 g tuna salad for dinner.", "I planned 300 g tuna salad for dinner. Logged 150 g rice."],
    ["Drink 500 ml of water.", "Drink 500 ml of water. Logged 150 g rice."],
  ])("keeps every other sentence and says the amount after them: %s", (text, want) => { expect(reply(text, RICE)).toBe(want); });

  it("leaves the plan of another salad alone", () => {
    expect(reply("Logged chicken salad. I planned 300 g tuna salad.", { name: "chicken salad", grams: 200 }))
      .toBe("Logged chicken salad. I planned 300 g tuna salad. Logged 200 g chicken salad.");
  });

  it("takes a food whose name is only symbols for no name", () => {
    expect(reply("Drink 200 g of juice.", { name: "???", grams: 90 })).toBe("Drink 200 g of juice. Logged 90 g ???.");
  });

  it("knows a dish by the title of its log", () => {
    const items = [{ name: "bread", grams: 70 }, { name: "bacon", grams: 40 }], action = { ...log(...items), title: "BLT" };
    expect(withLoggedAmounts("A 300 g BLT for lunch.", [log({ name: "bread" }, { name: "bacon" })] as CoachActionInput[], [action] as unknown as CoachAction[]))
      .toBe("Logged 70 g bread and 40 g bacon.");
  });

  it("names every food once", () => {
    expect(reply("Logged for lunch:\n- 200 g rice\n- eggs, 100 g", RICE, EGGS)).toBe("Logged for lunch:\nLogged 150 g rice and 100 g eggs.");
  });

  it("stays as it is when the model gave the amounts and when nothing was logged", () => {
    const sent = [log({ name: "rice", grams: 200 })] as CoachActionInput[], text = "Logged 200 g rice.";
    expect(withLoggedAmounts(text, sent, [log({ name: "rice", grams: 200 })] as unknown as CoachAction[])).toBe(text);
    expect(withLoggedAmounts("Logged rice.", [log({ name: "rice" })] as CoachActionInput[], [])).toBe("Logged rice.");
  });

  it("reads the food rules on the text that the person sees, also beside a shopping confirmation", async () => {
    const text = "Logged rice and milk. Added apples to your shopping list. - rice milk.";
    const items = [{ name: "rice", grams: 150 }, { name: "milk", grams: 240 }];
    const amounts = (said: string) => reply(said, ...items);
    expect(amounts(text)).toContain("rice milk");
    const scan = await startReplyScan({ userId: "u", text, named: [], profile: { ...EMPTY_PROFILE, banned_categories: ["shellfish"] },
      evidence: { "rice milk": { foodRefId: "3f1b1a2c-0000-4000-8000-000000000001", allergenTags: [], category: [], onEatsList: false, onAvoidList: true } },
      actions: [{ kind: "add_to_shopping_list", names: ["apples"] }] as unknown as CoachAction[],
      groundedLogged: Promise.resolve({ names: new Set(["rice", "milk"]), refs: new Set<string>(), amounts }),
    }, { searchFoods: async () => [] }, Date.now() + 1000);
    expect(scan.failing.map((f) => f.name)).toContain("rice milk");
  });
});
