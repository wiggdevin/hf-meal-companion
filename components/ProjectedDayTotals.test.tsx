import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ProjectedDayTotals from "./ProjectedDayTotals";
import { hasAll, lacksAll } from "@/tests/helpers/coloc/components/_helpers-b";
import type { Macros } from "@/lib/types";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";

const text = (html: string) => html.replace(/<span class="kcal font-semibold">([^<]*)<\/span>/g, "$1");
const consumed: Macros = { kcal: 1200, protein: 80, carbs: 130, fat: 69 };
const targets: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const renderTotals = (added: Macros | null, replaced?: Macros,
  proj: { consumed: Macros; targets: Macros | null } = { consumed, targets }) =>
  renderToStaticMarkup(<ProjectedDayTotals projection={proj} added={added} replaced={replaced} />);

describe("ProjectedDayTotals", () => {
  it("adds portion, marks only exceeded goals, and replaces consumed meal or resolved eaten slot", () => {
    const added = renderTotals({ kcal: 500, protein: 20, carbs: 40, fat: 51 });
    hasAll(added, ["Fat 69 → 120 / 70 g", '<span class="kcal font-semibold">1,700</span>',
      'aria-label="Fat 69 to 120 of 70 g, 50 g over"', 'data-over-goal="fat"']);
    expect(text(added)).toContain("Calories 1,200 → 1,700 / 2,000 kcal");
    expect(added).not.toContain('data-over-goal="calories"');
    const repl = renderTotals({ kcal: 600, protein: 50, carbs: 40, fat: 20 }, { kcal: 400, protein: 30, carbs: 20, fat: 10 });
    expect([text(repl).includes("Calories 1,200 → 1,400 / 2,000 kcal"), repl.includes("Fat 69 → 79 / 70 g")]).toEqual([true, true]);
    const store = defaultStore();
    store.days["2026-09-07"] = { date: "2026-09-07", eaten: { "meal-1": "2026-09-07T12:00:00Z" },
      itemOverrides: { "meal-1": { baseMealId: null, title: "Lunch", components: [
        { name: "Lunch", role: "protein", qty: 1, unit: "whole", macros: { kcal: 400, protein: 30, carbs: 20, fat: 10 } },
      ] } } };
    const day = resolveDay(store, "2026-09-07");
    const eaten = day.slots.find((s) => s.slot === "meal-1")!;
    expect(day.consumed.kcal).toBe(400);
    expect(text(renderTotals({ kcal: 600, protein: 50, carbs: 40, fat: 20 }, eaten.macros, { consumed: day.consumed, targets })))
      .toContain("Calories 400 → 600 / 2,000 kcal");
  });

  it("uses alert colour when calories exceed target and omits invented numbers when data is missing", () => {
    const over = renderTotals({ kcal: 1000, protein: 0, carbs: 0, fat: 0 });
    expect(over).toContain('data-over-goal="calories"');
    lacksAll(over, ["kcal font-semibold"]);
    expect(renderTotals(consumed, undefined, { consumed, targets: null })).toContain("Daily targets unavailable");
    expect(renderTotals(null)).toContain("Nutrition data unavailable");
  });
});
