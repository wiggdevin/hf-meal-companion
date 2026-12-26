import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { registry } from "@/components/genui/registry";
import type { UiNode } from "@/lib/coach/ui-blocks";
import { GENUI_ACTIONS, GENUI_COMPONENTS, genUiCatalog } from "@/lib/genui/catalog";
import { specFromUiNode } from "@/lib/genui/from-ui-block";
import { GENUI_ACTION_NAMES } from "@/lib/genui/spec";

const EVERY_PART: UiNode = { type: "card", title: "Tonight", children: [
  { type: "text", variant: "eyebrow", text: "Wed, Dec 9" },
  { type: "metric_row", items: [{ label: "Calories", value: "450 kcal", delta: "-120" }] },
  { type: "food_item", name: "Grilled chicken salad", grams: 320 },
  { type: "list", rows: [{ title: "Quinoa, cooked", trailing: "100 g" }] },
  { type: "meal", view: "prep", name: "Salmon and rice", kcal: 540, protein: 42, carbs: 50, fat: 18, items: ["150 g Salmon"] },
  { type: "progress", items: [{ nutrient: "protein", value: 66, target: 140 }] },
  { type: "note", eyebrow: "Next", text: "Dinner covers the rest." },
  { type: "question", ask: "Which of these look good?", pick: "many", options: ["Tofu", "Eggs", "Salmon"] },
  { type: "link", page: "shop" },
  { type: "button_group", actions: [{ id: "a", label: "Log dinner", variant: "primary" }] },
] };

describe("the catalog of generated UI", () => {
  it("has a React part and an action name for everything it lists", () => {
    expect(Object.keys(registry).sort()).toEqual(Object.keys(GENUI_COMPONENTS).sort());
    expect([...GENUI_ACTION_NAMES].sort()).toEqual(Object.keys(GENUI_ACTIONS).sort());
  });

  it("accepts the spec of every card the server can store, and nothing outside the list", () => {
    // Parts that only the phone's own screens use (tests/genui/{start,about}.test.tsx).
    const PHONE_ONLY = ["Screen", "Greeting", "Bars", "Tiles", "Tile", "Source"];
    const spec = specFromUiNode(EVERY_PART);
    const used = new Set(Object.values(spec.elements).map((e) => e.type));
    expect([...used, ...PHONE_ONLY].sort()).toEqual(Object.keys(GENUI_COMPONENTS).sort());
    expect(genUiCatalog.validate(spec)).toMatchObject({ success: true });
    for (const { type, props } of Object.values(spec.elements)) {
      expect(GENUI_COMPONENTS[type as keyof typeof GENUI_COMPONENTS].props.safeParse(JSON.parse(JSON.stringify(props))).success).toBe(true);
    }
    const foreign = { ...spec, elements: { ...spec.elements, [spec.root]: { type: "iframe", props: { src: "x" }, children: [] } } };
    expect(genUiCatalog.validate(foreign).success).toBe(false);
  });

  it("stays off the phone: client code imports only its types", () => {
    const files = execFileSync("git", ["grep", "-l", "--untracked", "lib/genui/catalog", "--", "app", "components", "lib"], { encoding: "utf8" })
      .trim().split("\n").filter((file) => !file.startsWith("lib/server/"));
    expect(files).toContain("components/genui/registry.tsx");
    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n").filter((line) => /from "@\/lib\/genui\/catalog"/.test(line));
      expect([file, lines.filter((line) => !line.startsWith("import type "))]).toEqual([file, []]);
    }
  });
});
