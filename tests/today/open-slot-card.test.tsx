// @vitest-environment jsdom
/** Opening a meal from the Overview or the Review button focuses a control the person can see, never the hidden Clear tray. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SlotCard from "@/components/SlotCard";
import { openSlotCard } from "@/lib/today/open-slot-card";
import type { ResolvedSlot } from "@/lib/types";
import { btn, ZERO_MACROS } from "./_fixtures";

const PLANNED: ResolvedSlot = {
  slot: "meal-1", time: "08:00", label: "Meal 1", components: [], macros: ZERO_MACROS, eaten: false,
  meal: { id: "mine", slot: "meal-1", name: "Rice bowl", components: [], macros: ZERO_MACROS, prepMinutes: 0, tags: [] },
};
const show = (slot: ResolvedSlot) => {
  const act = { onClear: vi.fn(), onDelete: vi.fn(), onToggleEaten: vi.fn() };
  render(<SlotCard slot={slot} variant="standard" canSwap onOpenSwap={() => {}} onPlanWithCoach={() => {}} {...act} />);
  return act;
};
const open = () => act(async () => { openSlotCard("meal-1"); });
const expanded = (name: string) => btn(name).getAttribute("aria-expanded");

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

it("expands a planned meal and focuses its own toggle, so a second press never clears or eats the meal", async () => {
  const acts = show(PLANNED); await open();
  expect([document.activeElement, expanded("Collapse Meal 1"), expanded("More for Meal 1")]).toEqual([btn("Collapse Meal 1"), "true", "false"]);
  // Growing the card would stop a smooth scroll half way, so this one jumps.
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
  fireEvent.click(document.activeElement!);
  for (const fn of Object.values(acts)) expect(fn).not.toHaveBeenCalled();
});

it("leaves an expanded meal as it is", async () => {
  show(PLANNED); await act(async () => { fireEvent.click(btn("Expand Meal 1")); });
  const toggles = () => [...document.querySelectorAll("[aria-expanded]")].map((b) => b.getAttribute("aria-expanded"));
  const before = toggles(); await open();
  expect([toggles(), document.activeElement]).toEqual([before, btn("Collapse Meal 1")]);
});

it("focuses the first visible control of an empty meal and keeps its tray closed", async () => {
  show({ ...PLANNED, meal: null }); await open();
  expect([document.activeElement?.closest('[aria-hidden="true"]'), document.activeElement?.textContent, expanded("More for Meal 1")])
    .toEqual([null, "Plan", "false"]);
});
