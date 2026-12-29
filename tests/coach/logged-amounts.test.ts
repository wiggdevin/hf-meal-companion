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
    ["Got it, I logged 200 g rice.", RICE, "Logged 150 g rice."],
    ["Nice. I’ve logged some rice! Anything else?", RICE, "Nice. Logged 150 g rice. Anything else?"],
    ["Logged a strawberry, 12 g.", { name: "strawberries", grams: 120 }, "Logged 120 g strawberries."],
    ["Logged a usual serving of chicken breast for lunch.", { name: "chicken breast, roasted", grams: 150 }, "Logged 150 g chicken breast, roasted."],
    ["Logged 160 g cooked rice for lunch.", RICE, "Logged 150 g rice."],
    ["Logged approx. 200 g rice, about 260 kcal.", RICE, "Logged 150 g rice."],
    ["Logged a Dr. Pepper, 355 g, for lunch.", { name: "Dr. Pepper", grams: 370 }, "Logged 370 g Dr. Pepper."],
    ["Logged one serving of rice for lunch. I assumed 200 g, so tell me if it was more.", RICE, "Logged 150 g rice. I assumed a usual serving, so tell me if it was more."],
    ["Logged rice. I estimated 200 g of rice.", RICE, "Logged 150 g rice. I estimated a usual serving of rice."],
    ["Logged it.", RICE, "Logged 150 g rice."],
    ["I added 200 g rice to your log.", RICE, "Logged 150 g rice."],
    ["I’ve recorded 200 g of rice for lunch.", RICE, "Logged 150 g rice."],
    ["I added 200 g.", RICE, "Logged 150 g rice."],
    ["200 g rice is in your log.", RICE, "Logged 150 g rice."],
    ["Logged 500 ml water. Logged one serving of Rice for lunch.", RICE, "Logged 500 ml water. Logged 150 g rice."],
  ])("comes from the log: %s", (text, item, want) => { expect(reply(text, item)).toBe(want); });

  it("drops the energy that the model gave for an amount it did not know", () => {
    const OATS = { name: "oats", grams: 50 };
    for (const [text, want] of [
      ["Logged oats. That was 600 kcal.", "Logged 50 g oats."],
      ["Logged oats. Nice choice. The oats are about 600 calories.", "Logged 50 g oats. Nice choice."],
      ["Logged oats. About 600 kcal. You have 900 kcal left today.", "Logged 50 g oats. You have 900 kcal left today."],
      ["Logged oats, that was 600 kcal.", "Logged 50 g oats."],
    ]) expect(reply(text, OATS)).toBe(want);
  });

  it("knows a dish by the title of its log", () => {
    const items = [{ name: "bread", grams: 70 }, { name: "bacon", grams: 40 }], action = { ...log(...items), title: "BLT" };
    expect(withLoggedAmounts("Logged a 300 g BLT for lunch.", [log({ name: "bread" }, { name: "bacon" })] as CoachActionInput[], [action] as unknown as CoachAction[]))
      .toBe("Logged 70 g bread and 40 g bacon.");
  });

  it("names every food once", () => {
    for (const text of ["Logged some rice. Logged two eggs.", "Logged rice for lunch. I also logged two eggs.", "Logged for lunch:\n- 200 g rice\n- 2 eggs", "Logged your lunch:\n1. Rice, 200 g\n2. **Eggs**: 100 g"]) expect(reply(text, RICE, EGGS)).toBe("Logged 150 g rice and 100 g eggs.");
  });

  it.each([
    ["Logged rice for lunch:\n- rice\n\nYou have 600 kcal left today\n\nDrink some water too.", RICE, "Logged 150 g rice.\n\nYou have 600 kcal left today\n\nDrink some water too."],
    ["Logged 200 g of rice for meal 1 and moved dinner to 19:30.", RICE, "Logged rice for meal 1 and moved dinner to 19:30. Logged 150 g rice."],
    ["Logged rice (about 200 g) and moved dinner to 19:30", RICE, "Logged rice and moved dinner to 19:30. Logged 150 g rice."],
    ["Logged your hamstring session, 40 minutes. The ham is in your log too.", { name: "ham", grams: 80 }, "Logged your hamstring session, 40 minutes. The ham is in your log too."],
    ["Logged 58.1 kg. Logged one serving of rice for breakfast.", RICE, "Logged 58.1 kg. Logged 150 g rice."],
    ["Logged one serving of rice for lunch. Still open today:\n- Meal 4 at 16:00\n- 150 g rice", RICE, "Logged 150 g rice. Still open today:\n- Meal 4 at 16:00\n- 150 g rice"],
    ["Logged chicken breast (43 g protein) and moved dinner to 19:30.", { name: "chicken breast", grams: 140 }, "Logged chicken breast (43 g protein) and moved dinner to 19:30. Logged 140 g chicken breast."],
    ["Logged a 200 g serving of rice and moved dinner to 19:30.", RICE, "Logged a serving of rice and moved dinner to 19:30. Logged 150 g rice."],
    ["Logged 120 g crème brûlée and moved dinner to 19:30.", { name: "crème brûlée", grams: 100 }, "Logged crème brûlée and moved dinner to 19:30. Logged 100 g crème brûlée."],
    ["Skipped Meal 5 and logged one yogurt, 170 g.", { name: "Greek yogurt", grams: 200 }, "Skipped Meal 5 and logged one yogurt. Logged 200 g Greek yogurt."],
    ["Logged 250 ml water and your tea.", { name: "tea", grams: 240 }, "Logged 250 ml water and your tea. Logged 240 g tea."],
    ["I added 200 g rice and moved dinner to 19:30.", RICE, "I added rice and moved dinner to 19:30. Logged 150 g rice."],
    ["Logged rice. I used 250 g tomatoes in the sauce.", RICE, "Logged 150 g rice. I used 250 g tomatoes in the sauce."],
    ["Logged rice. I used 250 g of tomatoes.", RICE, "Logged 150 g rice. I used 250 g of tomatoes."],
    ["Logged 200 g rice (200 g, contains peanuts) and moved dinner.", RICE, "Logged rice (contains peanuts) and moved dinner. Logged 150 g rice."],
    ["Logged rice (200 g, about 260 kcal) and moved dinner.", RICE, "Logged rice and moved dinner. Logged 150 g rice."],
    ["Logged rice. I assumed 200 g of it.", RICE, "Logged 150 g rice. I assumed a usual serving of it."],
    ["Logged rice. I assumed 200 g cooked.", RICE, "Logged 150 g rice. I assumed a usual serving cooked."],
    ["Logged rice (200,5 g) and moved dinner.", RICE, "Logged rice and moved dinner. Logged 150 g rice."],
  ])("keeps what else it says: %s", (text, item, want) => { expect(reply(text, item)).toBe(want); });

  it("stays as it is when the model gave the amounts, when nothing was logged, and when it does not speak of the log", () => {
    const sent = [log({ name: "rice", grams: 200 })] as CoachActionInput[], text = "Logged 200 g rice.";
    expect(withLoggedAmounts(text, sent, [log({ name: "rice", grams: 200 })] as unknown as CoachAction[])).toBe(text);
    expect(withLoggedAmounts("Logged rice.", [log({ name: "rice" })] as CoachActionInput[], [])).toBe("Logged rice.");
    for (const kept of ["Enjoy your rice!", "Have you logged rice today?", "Logged 500 ml water.", "This rice has added iron.", "You could try 200 g rice tomorrow.", "I added 30 g protein to the target.", "I added 200 g rice to your plan for tomorrow.", "Your log now shows 450 g rice for today.", "I saved that.", "Added it to your plan."]) expect(reply(kept, RICE)).toBe(kept);
  });

  it("reads the food rules on the text that the person sees, also beside a shopping confirmation", async () => {
    const text = "Logged rice and milk. Added apples to your shopping list. - 200 g rice milk.";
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
