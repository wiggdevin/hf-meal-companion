// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, within } from "@testing-library/react";
import OverviewFace, { COCKPIT_MAX_BLOCKS, type CockpitData } from "./OverviewFace";
import DayCard from "@/components/today/DayCard";
import { CardToneContext } from "@/components/ui/CardFrame";
import type { RebalancePanel } from "@/lib/rebalance/panel";
import { attr, overviewData, reduced, renderReduced, stubJsdomScroll } from "@/tests/helpers/coloc/components/today/_test-helpers";

const NEXT = { slot: "meal-3" as const, label: "Meal 3", name: "Salmon & rice", time: "12:30", kcal: 640, protein: 42, image: null };
const REBALANCE: RebalancePanel = {
  show: true, state: "under", tone: "nudge", copyKey: "under",
  numbers: { targetKcal: 2000, recordedKcal: 760, leftKcal: 1240, plannedKcal: 1800,
    intake: { status: "complete", estimatedSlots: 0, unknownSlots: 0, unknownItems: 0, unknownEntries: 0, partial: false },
    proteinTargetG: 140, proteinConsumedG: 62 },
  cards: [{ slot: "meal-2", label: "Lunch", time: "12:30", kcal: 600, status: "missed", highlight: true }],
};
vi.mock("@/components/today/overview/CompanionSlot", () => ({ default: () => <div data-slot="companion" /> }));
vi.mock("@/components/today/overview/TrendsSlot", () => ({ default: () => <div data-slot="trends" /> }));
const data = (over: Partial<CockpitData> = {}): CockpitData => ({
  ...overviewData({ dayType: "rest", targets: { kcal: 2000, protein: 140, carbs: 200, fat: 70 },
    consumed: { kcal: 760, protein: 62, carbs: 80, fat: 30 }, water: { cups: 4, goal: 8, unit: "cups" },
    next: NEXT, planned: 4 }), eaten: 2, ...over,
});
function mount(over: Partial<CockpitData> = {}) {
  const onMarkEaten = vi.fn(), onOpenSlot = vi.fn();
  const face = (d: CockpitData) => <CardToneContext.Provider value={{ depth: 0, face: "raised" }}>
    <OverviewFace data={d} active /></CardToneContext.Provider>;
  const utils = renderReduced(face(data({ onMarkEaten, onOpenSlot, ...over })));
  return { ...utils, onMarkEaten, onOpenSlot, root: () => utils.container.querySelector<HTMLElement>("[data-cockpit]")!,
    rerenderWith: (d: Partial<CockpitData>) => utils.rerender(reduced(face(data({ onMarkEaten, onOpenSlot, ...d })))) };
}
beforeEach(() => {
  stubJsdomScroll(); const el = document.createElement("section"); el.id = "day-nutrients"; document.body.append(el);
});
afterEach(() => { cleanup(); document.getElementById("day-nutrients")?.remove(); });

describe("OverviewFace", () => {
  it("with targets, partly measured day, and without targets", () => {
    const { root, rerenderWith } = mount();
    const summary = within(root()).getByRole("button", { name: /^1,240 kcal left\./ });
    for (const s of ["1,240", "kcal left", "760 of 2,000 eaten", "62/140 g", "80/200 g", "30/70 g"]) {
      expect(summary.textContent).toContain(s);
    }
    expect(attr(summary, "aria-label")).toContain("Protein 62 of 140 grams");
    fireEvent.click(summary); expect(document.getElementById("day-nutrients")!.scrollIntoView).toHaveBeenCalled();
    rerenderWith({ consumed: { kcal: 2180, protein: 150, carbs: 220, fat: 75 } });
    expect(within(root()).getByRole("button", { name: /^180 kcal over\./ })).toBeTruthy();
    rerenderWith({ consumed: { kcal: 760, protein: 62, carbs: 80, fat: 30 }, partial: true });
    const partial = within(root()).getByRole("button", { name: /^at most 1,240 kcal left\./ });
    expect([partial.textContent?.includes("at most kcal left"), partial.textContent?.includes("at least 760 of 2,000 eaten"),
      attr(partial, "aria-label")?.includes("Protein at least 62 of 140 grams")]).toEqual([true, true, true]);
    rerenderWith({ targets: null });
    expect([Boolean(within(root()).getByRole("heading", { name: "Finish your profile" })),
      attr(within(root()).getByRole("link", { name: "Set up" }), "href"),
      /kcal left|kcal over|\/140 g/.test(root().textContent ?? ""),
      root().textContent?.includes("Salmon & rice")]).toEqual([true, "/settings", false, true]);
  });

  it("meals: opens slot, marks eaten, blocks sliding/replaced check taps, and handles all-eaten/empty/unknown", () => {
    const v1 = mount(); const meals = within(v1.root()).getByRole("region", { name: "Meals" });
    expect([meals.textContent?.includes("2 of 4 meals"), meals.textContent?.includes("Next · 12:30 PM")]).toEqual([true, true]);
    fireEvent.click(within(meals).getByRole("button", { name: /^Next: Salmon & rice at 12:30 PM, 640 kcal/ }));
    expect(v1.onOpenSlot).toHaveBeenCalledWith("meal-3");
    fireEvent.click(within(v1.root()).getByRole("button", { name: "Mark Salmon & rice eaten" }));
    expect(v1.onMarkEaten).toHaveBeenCalledWith("meal-3");
    v1.rerenderWith({ eaten: 3, next: { ...NEXT, slot: "meal-4", name: "Yogurt", time: "16:00" } });
    expect([within(v1.root()).queryByRole("button", { name: "Mark Salmon & rice eaten" }),
      Boolean(within(v1.root()).getByRole("button", { name: "Mark Yogurt eaten" }))]).toEqual([null, true]); v1.unmount();

    const v2 = mount(); v2.rerenderWith({ eaten: 3, next: { ...NEXT, slot: "meal-4", name: "Yogurt", time: "16:00" } });
    fireEvent.click(within(v2.root()).getByRole("button", { name: "Mark Yogurt eaten" }));
    expect(v2.onMarkEaten).not.toHaveBeenCalled(); v2.unmount();
    const v3 = mount(); v3.rerenderWith({ next: { ...NEXT, name: "Peanut noodles" } });
    fireEvent.click(within(v3.root()).getByRole("button", { name: "Mark Peanut noodles eaten" }));
    expect(v3.onMarkEaten).not.toHaveBeenCalled();
    v3.rerenderWith({ next: null, eaten: 4 });
    expect([v3.root().textContent?.includes("4 of 4 meals"),
      v3.root().textContent?.includes("Every planned meal on this day is eaten.")]).toEqual([true, true]);
    v3.rerenderWith({ next: null, planned: 0, eaten: 0 });
    expect(v3.root().textContent).toContain("No meals are planned for this day.");
    v3.rerenderWith({ eaten: undefined }); expect(v3.root().textContent).not.toMatch(/\d of 4 meals/);
  });

  it("rebalance, next step, and cockpit budget: keeps <=6 recessed cards and water cup in DayCard header only", () => {
    const { root, onOpenSlot, rerenderWith } = mount({ rebalance: { show: false } });
    expect([within(root()).queryByRole("region", { name: "Rebalance my day" }),
      within(root()).queryByRole("button", { name: /water/i }),
      root().querySelector("[data-next-step]")?.textContent]).toEqual([null, null, "Tick each meal once you've had it."]);
    rerenderWith({ rebalance: REBALANCE, water: { cups: 0, goal: 8, unit: "cups" } });
    const row = within(root()).getByRole("region", { name: "Rebalance my day" });
    expect(row.textContent).toContain("1240 kcal left today");
    fireEvent.click(within(row).getByRole("button", { name: "View meal: Lunch" })); expect(onOpenSlot).toHaveBeenCalledWith("meal-2");
    expect([root().querySelectorAll("[data-next-step]").length, root().querySelector("[data-next-step]")?.textContent])
      .toEqual([1, "No water yet today. Tap the cup to log some."]);
    const blocks = [...root().children] as HTMLElement[];
    expect([blocks.length <= COCKPIT_MAX_BLOCKS, blocks.slice(-2).map((b) => attr(b, "data-slot"))])
      .toEqual([true, ["companion", "trends"]]);
    for (const b of blocks) if (!b.hasAttribute("data-next-step") && !b.hasAttribute("data-slot")) {
      expect([b.className.includes("card-sm"), b.className.includes("card-recess"), b.className.includes("shell")])
        .toEqual([true, true, false]);
    }
    expect(root().querySelectorAll(".card-md, .card-lg")).toHaveLength(0);
    renderReduced(<DayCard calendar={<div>Week calendar</div>} overview={data({ onAddCup: () => {}, onSetCups: () => {} })} />);
    const card = document.querySelector<HTMLElement>('section[aria-label="Day"]')!;
    expect([within(card.querySelector<HTMLElement>('[data-face="overview"]')!).queryAllByRole("button", { name: /water/i }).length,
      within(card.querySelector("header")!).getAllByRole("button", { name: /water/i }).length]).toEqual([0, 1]);
  });
});
