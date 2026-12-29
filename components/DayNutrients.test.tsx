// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayDismissalKey } from "@/lib/today/presentation";
import type { LoggedItem, ResolvedDay } from "@/lib/types";
import DayNutrients from "./DayNutrients";
import NutrientBreakdown from "./NutrientBreakdown";
import { btn, makeLoggedFood, makeLoggedItem, setProp, swipeTouch, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const fibre = { amount: 6, unit: "g", basis: "per_100g" as const, source: "test", source_version: "1", revision_id: null };
const dayFor = (date: string): ResolvedDay => {
  const entry = makeLoggedFood({
    id: "e1", foodId: "oats", name: "Oats", portionLabel: "1 cup", grams: 80,
    macros: { kcal: 300, protein: 10, carbs: 54, fat: 5 }, at: `${date}T08:00:00.000Z`,
    items: [makeLoggedItem({
      food_ref_id: "ref", grams: 80, unit: "cup", snapshot: { fiber_total: fibre },
      foodId: "oats", name: "Oats", portionLabel: "1 cup", macros: { kcal: 300, protein: 10, carbs: 54, fat: 5 },
    })],
  });
  return { date, dayType: "rest", isFloorDay: false, targets: null, slots: [], extras: [entry], consumed: entry.macros, waterCups: 0 };
};
const CARD = { name: "Nutrients today" };
const CLEAR = "Clear the nutrients card for this day";
const show = (date = "2026-09-28", accountId: string | null = "user-a") =>
  render(<DayNutrients day={dayFor(date)} accountId={accountId} />);
const withCapture = (fn: (cap: ReturnType<typeof vi.fn>) => void) => {
  const cap = vi.fn(); setProp(Element.prototype, "setPointerCapture", cap);
  try { fn(cap); } finally { delete (Element.prototype as { setPointerCapture?: unknown }).setPointerCapture; }
};

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("DayNutrients", () => {
  it("dismisses via Clear, persists per date/account, handles storage errors and null account", () => {
    const first = show();
    expect(screen.getByRole("region", CARD)).toBeTruthy();
    expect(btn(CLEAR).textContent).toContain("Clear");
    tap(CLEAR);
    expect(screen.queryByRole("region", CARD)).toBeNull();
    expect(sessionStorage.getItem(todayDismissalKey("user-a", "2026-09-28", "nutrients"))).toBe("1");
    first.unmount();
    const again = show();
    expect(screen.queryByRole("region", CARD)).toBeNull();
    again.rerender(<DayNutrients day={dayFor("2026-09-29")} accountId="user-a" />);
    expect(screen.getByRole("region", CARD)).toBeTruthy();
    again.rerender(<DayNutrients day={dayFor("2026-09-28")} accountId="user-b" />);
    expect(screen.getByRole("region", CARD)).toBeTruthy();
    again.rerender(<DayNutrients day={dayFor("2026-09-28")} accountId="user-a" />);
    expect(screen.queryByRole("region", CARD)).toBeNull();

    cleanup(); sessionStorage.clear(); show("2026-09-28", null); tap(CLEAR);
    expect([screen.queryByRole("region", CARD), sessionStorage.length]).toEqual([null, 0]);
    cleanup();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    show(); expect(screen.getByRole("region", CARD)).toBeTruthy(); tap(CLEAR);
    expect(screen.queryByRole("region", CARD)).toBeNull();
  });

  it("handles swipe reveal/cancel/dismiss, keyboard activation, and pointer capture rules", () => {
    const { container } = show();
    const card = () => container.querySelector("[data-swipe-card]") as HTMLElement;
    swipeTouch(card(), -100, 90);
    expect([card().getAttribute("data-swipe"), card().style.translate]).toEqual(["rest", "0px 0"]);
    swipeTouch(card(), -80, 4);
    expect([card().getAttribute("data-swipe"), Boolean(screen.getByRole("region", CARD))]).toEqual(["revealed", true]);
    fireEvent.pointerDown(card(), { pointerType: "touch", clientX: 300, clientY: 100 });
    fireEvent.pointerCancel(card(), { pointerType: "touch" });
    expect(card().getAttribute("data-swipe")).toBe("revealed");
    swipeTouch(card(), -240, 10);
    expect(screen.queryByRole("region", CARD)).toBeNull();

    cleanup(); sessionStorage.clear();
    const kb = show();
    swipeTouch(kb.container.querySelector("[data-swipe-card]") as HTMLElement, -20);
    const toggle = btn(/nutrients have data today/);
    expect([toggle.getAttribute("aria-expanded"), toggle.hasAttribute("aria-controls")]).toEqual(["false", false]);
    fireEvent.click(toggle, { detail: 0 });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).not.toBeNull();

    cleanup(); sessionStorage.clear();
    withCapture((cap) => {
      const cardEl = show().container.querySelector("[data-swipe-card]") as HTMLElement;
      for (const b of [btn(CLEAR), btn(/nutrients have data today/)]) {
        fireEvent.pointerDown(b, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 100 });
        fireEvent.pointerMove(b, { pointerType: "touch", pointerId: 7, clientX: 60, clientY: 102 });
        fireEvent.pointerUp(b, { pointerType: "touch", pointerId: 7, clientX: 60, clientY: 102 });
        expect([cap.mock.calls.length, cardEl.getAttribute("data-swipe")]).toEqual([0, "rest"]);
      }
      fireEvent.pointerDown(screen.getByText(/g reference range|No fibre logged yet/),
        { pointerType: "touch", pointerId: 3, clientX: 300, clientY: 100 });
      fireEvent.pointerMove(cardEl, { pointerType: "touch", pointerId: 3, clientX: 298, clientY: 130 });
      expect(cap).not.toHaveBeenCalled();
      fireEvent.pointerMove(cardEl, { pointerType: "touch", pointerId: 3, clientX: 220, clientY: 104 });
      expect(cap).toHaveBeenCalledExactlyOnceWith(3);
      tap(CLEAR); expect(screen.queryByRole("region", CARD)).toBeNull();
    });
  });
});

describe("NutrientBreakdown", () => {
  it("heads measured entries with grams and unknown-mass entries with count/unit plus partial note", () => {
    const item = makeLoggedItem({
      seq: 1, grams: 480, qty: 2, foodId: "f", name: "Grandma stew", portionLabel: "cup",
      macros: { kcal: 300, protein: 40, carbs: 30, fat: 16 },
      snapshot: { protein: { amount: 40, unit: "g", basis: "per_100g", source: "user",
        source_version: "local", revision_id: null } } as LoggedItem["snapshot"],
    });
    const measured = makeLoggedFood({
      id: "e1", foodId: "f", name: "Grandma stew", portionLabel: "cup", qty: 2, grams: 480,
      macros: item.macros, at: "2026-11-02T17:00:00.000Z", items: [item],
    });
    const unknown = makeLoggedFood({ ...measured, grams: 0, massUnknown: true, items: [{ ...item, grams: null, unit: "cup", snapshot: {
      protein: { amount: 40, unit: "g", basis: "per_unit", per_unit: 20, source: "user", source_version: "per_unit", revision_id: null },
    } as LoggedItem["snapshot"] }] });
    const mHtml = renderToStaticMarkup(<NutrientBreakdown entry={measured} />);
    const uHtml = renderToStaticMarkup(<NutrientBreakdown entry={unknown} />);
    expect(mHtml).toContain("480 g"); expect(mHtml).not.toContain("Partly measured");
    expect(uHtml).not.toContain("0 g · 1 measured item");
    expect(uHtml).toContain("2 × cup · 1 measured item"); expect(uHtml).toContain("Partly measured");
  });
});

describe("focus after Clear (LOG-B5)", () => {
  it("moves to the plan heading below instead of being lost with the card", () => {
    const plan = document.createElement("div");
    plan.innerHTML = '<div class="plan-title"><h2>Your suggested meal plan</h2></div>';
    document.body.appendChild(plan);
    try {
      show("2026-09-30", "user-focus");
      const clear = screen.getByRole("button", { name: CLEAR });
      clear.focus(); fireEvent.click(clear);
      expect(document.activeElement).toBe(plan.querySelector("h2"));
    } finally { plan.remove(); }
  });
});
