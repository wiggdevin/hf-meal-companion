import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FullPanel, panelSpoken } from "@/components/today/LiveWidgetPanels";
import { WIDGET_PANELS, cleanPrefs } from "@/lib/today/widget-prefs";
import { panelData } from "@/tests/helpers/coloc/components/today/_test-helpers";

const data = panelData({ consumed: { kcal: 500, protein: 60, carbs: 40, fat: 20 } });
const macrosIn = (markup: string) => [...markup.matchAll(/<g[^>]*data-macro="(\w+)"/g)].map((m) => m[1]);

describe("the liquid rings views", () => {
  it("are selectable panels and announce numbers to screen readers", () => {
    expect(WIDGET_PANELS).toEqual(expect.arrayContaining(["rings", "macroRings"]));
    expect(cleanPrefs({ panels: ["rings", "macroRings"], expanded: true, index: 1 }).panels).toEqual(["rings", "macroRings"]);
    expect(panelSpoken("rings", data)).toMatch(/1,500 kcal left/);
    expect(panelSpoken("macroRings", data)).toMatch(/90 grams protein left/);
    expect(panelSpoken("macroRings", data)).not.toMatch(/kcal/);
  });

  it.each([
    ["rings", ["kcal", "protein", "carbs", "fat"], "draws all four rings with Sprout in the middle"],
    ["macroRings", ["protein", "carbs", "fat"], "draws the three macro rings without calories"],
  ] as const)("%s: %s", (panel, expected, _label) => {
    const markup = renderToStaticMarkup(<FullPanel panel={panel} data={data} centre={<i>sprout</i>} />);
    expect([macrosIn(markup), markup.includes("<i>sprout</i>")]).toEqual([expected, true]);
  });
});
