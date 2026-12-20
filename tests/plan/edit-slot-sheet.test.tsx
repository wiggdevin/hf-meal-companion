import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import EditSlotSheet from "@/components/EditSlotSheet";
import type { Food } from "@/lib/foods";
import type { FoodComponent } from "@/lib/types";

const espresso: FoodComponent = { name: "Espresso", qty: 1, unit: "oz", role: "free",
  macros: { kcal: 3, protein: 0, carbs: 1, fat: 0 } };
const oatMilk: FoodComponent = { name: "Oat milk", qty: 1, unit: "cup", role: "free",
  macros: { kcal: 125, protein: 3, carbs: 17, fat: 5 } };
const foods: Record<string, Food> = { oat: { id: "oat", name: "Oat milk", role: "carb", unit: "cup",
  perUnit: { protein: 3, carbs: 17, fat: 5 }, status: "eats", updatedAt: "2026-09-20T00:00:00.000Z" } };
const render = (over: Partial<Parameters<typeof EditSlotSheet>[0]> = {}) => renderToStaticMarkup(
  <EditSlotSheet open label="Coffee" planned={[espresso, oatMilk]} override={undefined}
    target={{ kcal: 128, protein: 3, carbs: 18, fat: 5 }} foods={foods} onSave={() => {}} onClose={() => {}} {...over} />);
describe("EditSlotSheet", () => {
  it("renders planned per-line controls, totals, edited delta, reset cleared action, day preview, note and time input", () => {
    const html = render(), edited = render({ override: { baseMealId: "coffee-latte", components: [espresso] } });
    for (const part of ["Espresso", "Oat milk", 'aria-label="Change Espresso"', 'aria-label="Change Oat milk"',
      "128 calories"]) expect(html).toContain(part);
    expect([/Back to the plan/i.test(html), /Add something/i.test(html), edited.includes("Espresso"),
      /aria-label="Change Oat milk"/.test(edited)]).toEqual([true, true, true, false]);
    expect(render({ override: { baseMealId: "coffee-latte", components: [espresso, { ...oatMilk, name: "Whole milk",
      macros: { kcal: 168, protein: 8, carbs: 12, fat: 9 } }] } })).toMatch(/\+43/);
    const projection = { consumed: { kcal: 1500, protein: 90, carbs: 140, fat: 60 },
      targets: { kcal: 1800, protein: 120, carbs: 190, fat: 60 } };
    expect(render({ projection })).toContain("Fat 60 → 65 / 60 g");
    expect(render({ projection, replaced: { kcal: 128, protein: 3, carbs: 18, fat: 5 } })).toContain("Fat 60 → 60 / 60 g");
    const combined = render({ note: "Felt good", time: "12:30" });
    expect([combined.includes("Felt good</textarea>"), combined.includes('type="time"'),
      combined.includes('value="12:30"'), combined.includes('aria-label="Choose meal time"'),
      combined.includes("Save changes")]).toEqual([true, false, true, true, true]);
  });
});
