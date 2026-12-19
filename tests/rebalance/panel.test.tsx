// @vitest-environment jsdom
/** Phase 19 R2 / §7: RebalancePanel renders one View meal link per card, no action list, own missed label, and focuses SlotCard. */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RebalancePanel from "@/components/today/RebalancePanel";
import type { RebalancePanel as PanelData, RebalancePanelCard } from "@/lib/rebalance/panel";
import { openSlotCard } from "@/lib/today/open-slot-card";
import SlotCard from "@/components/SlotCard";
import type { ResolvedSlot } from "@/lib/types";

afterEach(cleanup);
const card = (over: Partial<RebalancePanelCard> = {}): RebalancePanelCard => ({
  slot: "meal-1", label: "Breakfast", time: "08:00", kcal: 500, status: "remaining", highlight: false, ...over,
});
const panelOf = (cards: RebalancePanelCard[]): Extract<PanelData, { show: true }> => ({
  show: true, state: "under", tone: "nudge", copyKey: "under", cards,
  numbers: { targetKcal: 2000, recordedKcal: 500, leftKcal: 1500, plannedKcal: 1800, proteinTargetG: 120, proteinConsumedG: 25,
    intake: { status: "complete", estimatedSlots: 0, unknownSlots: 0, unknownItems: 0, unknownEntries: 0, partial: false } },
});
const emptySlot = (slot: ResolvedSlot["slot"], time: string, label: string): ResolvedSlot => ({
  slot, time, label, meal: null, components: [], macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, eaten: false,
});

describe("RebalancePanel and openSlotCard", () => {
  it.each([
    ["missed", card({ slot: "meal-1", label: "Breakfast", status: "missed" })],
    ["remaining", card({ slot: "meal-2", label: "Lunch" })],
    ["empty", card({ slot: "meal-3", label: "Dinner", kcal: 0 })],
    ["logged", card({ slot: "meal-4", label: "Snack" })],
  ])("%s card renders one View meal link invoking onOpenSlot once", (_k, one) => {
    const onOpenSlot = vi.fn();
    render(<RebalancePanel panel={panelOf([one])} onOpenSlot={onOpenSlot} />);
    const row = within(screen.getByRole("list")).getByText(one.status === "missed" ? `${one.label} went by` : one.label).closest("li")!;
    const links = within(row).getAllByRole("button", { name: /view meal/i });
    expect(links).toHaveLength(1); links[0].click();
    expect(onOpenSlot).toHaveBeenCalledTimes(1); expect(onOpenSlot).toHaveBeenCalledWith(one.slot);
  });

  it("has no actions array, uses own missed label, hidden when show=false, and uses KcalText", () => {
    const panel = panelOf([card({ slot: "meal-2", label: "Dinner", status: "missed" }), card({ slot: "meal-3", label: "Snack" })]);
    expect("actions" in panel).toBe(false);
    for (const one of panel.cards) expect("actions" in one).toBe(false);
    const { container, rerender } = render(<RebalancePanel panel={panel} onOpenSlot={() => {}} />);
    const list = within(screen.getByRole("list"));
    expect(list.getByText("Dinner went by").closest("li")!.getAttribute("data-rebalance-card")).toBe("meal-2");
    expect(list.queryByText("Snack went by")).toBeNull();
    expect(list.getByText("Snack")).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["View meal", "View meal"]);
    expect(container.textContent).toContain("1500 kcal left today");
    expect(container.querySelector(".kcal")?.textContent).toBe("1500");
    rerender(<RebalancePanel panel={{ show: false }} onOpenSlot={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
  afterEach(() => { vi.restoreAllMocks(); });
  it.each([
    ["standard", emptySlot("meal-2", "12:30", "Lunch"), "meal-2", true, "Plan"],
    ["focus", emptySlot("meal-1", "08:00", "Breakfast"), "meal-1", true, "Plan with JADOS"],
    ["standard", emptySlot("meal-2", "12:30", "Lunch"), "meal-5", false, null],
  ] as const)("openSlotCard %s -> %s", (variant, slot, target, scrolled, text) => {
    render(<SlotCard slot={slot} variant={variant} canSwap={false} onToggleEaten={() => {}} onOpenSwap={() => {}}
      onPlanWithCoach={() => {}} {...(variant === "focus" ? { onLogWhatYouAte: () => {} } : {})} />);
    expect(() => openSlotCard(target)).not.toThrow();
    if (scrolled) { expect(Element.prototype.scrollIntoView).toHaveBeenCalled(); expect(document.activeElement?.textContent).toBe(text); }
    else expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});
