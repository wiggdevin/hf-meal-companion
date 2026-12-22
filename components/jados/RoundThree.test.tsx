// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { PantryItem } from "@/lib/shopping/types";
import type { ResolvedDay, Store } from "@/lib/types";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { loggedRange, macroShares } from "@/lib/today/jados";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { useCoachDockSubmit, clearCoachDockText } from "@/components/coach/use-dock-submit";
import PostLike from "./PostLike";
import { dismissSheet, pullSheet, tapFeedback } from "./phone-motion";
import Basket, { BasketLink } from "./Basket";
import AskDash from "./AskDash";
import FirstRun from "./FirstRun";
import Training from "./Training";
import Widgets from "./Widgets";
vi.mock("next/link", () => ({
  default: ({ children, onNavigate, href }: {
    children: ReactNode; onNavigate?: (event: { preventDefault: () => void }) => void; href: string;
  }) => <a href={href} onClick={(e) => { e.preventDefault(); onNavigate?.(e); }}>{children}</a>,
}));
const tap = (n: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: n }));
const txt = (s: string | RegExp) => screen.getByText(s);
const noTxt = (s: string | RegExp) => expect(screen.queryByText(s)).toBeNull();
const phone = (reduce = false, isNativeIOS = true) => {
  const feedback = vi.fn(); vi.stubGlobal("jadasNative", { isNativeIOS, feedback });
  vi.stubGlobal("matchMedia", () => ({ matches: reduce })); return feedback;
};
const makeDialog = () => {
  const dialog = document.createElement("dialog"); dialog.open = true; dialog.close = vi.fn();
  const sheet = dialog.appendChild(document.createElement("div")); sheet.className = "sheet"; return { dialog, sheet };
};
const switchAccount = (id: string) => act(() => { unbindAccount(); markAccountReady(bindAccount(id)); });
afterEach(() => { cleanup(); clearCoachDockText(); unbindAccount(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("phone interactions", () => {
  it("gives haptic feedback only once a tap flips liked state", () => {
    const feedback = phone(); const toggle = vi.fn();
    const { rerender } = render(<PostLike count={3} liked={false} toggle={toggle} />);
    fireEvent.click(screen.getByRole("button"));
    expect(toggle).toHaveBeenCalledOnce(); expect(feedback).not.toHaveBeenCalled();
    rerender(<PostLike count={4} liked toggle={toggle} />); expect(feedback).toHaveBeenCalledWith("light");
    rerender(<PostLike count={5} liked toggle={toggle} />); expect(feedback).toHaveBeenCalledOnce();
  });
  it("skips motion on reduced motion/web, keeps native haptics, and awaits one exit", async () => {
    for (const native of [false, true]) {
      const feedback = phone(native, native); const { dialog, sheet } = makeDialog();
      sheet.animate = vi.fn(); tapFeedback("select"); dismissSheet(dialog);
      expect(dialog.close).toHaveBeenCalledOnce(); expect(feedback).toHaveBeenCalledTimes(native ? 1 : 0);
      expect(sheet.animate).not.toHaveBeenCalled();
    }
    phone(); const { dialog, sheet } = makeDialog();
    sheet.animate = vi.fn().mockReturnValue({ finished: Promise.resolve(), cancel: vi.fn() });
    dismissSheet(dialog); dismissSheet(dialog); expect(dialog.close).not.toHaveBeenCalled();
    await Promise.resolve();
    expect([sheet.animate, dialog.close].map((fn) => (fn as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1]);
  });
  it("ignores controls and cancelled pulls, closes on committed downward drag", () => {
    phone(true);
    const { container } = render(
      <dialog open><div className="sheet"><div onPointerDown={pullSheet}>Title<button type="button">Close</button></div></div></dialog>,
    );
    const dialog = container.querySelector("dialog")!; dialog.close = vi.fn();
    Object.defineProperty(container.querySelector(".sheet")!, "offsetHeight", { value: 480 });
    const title = txt("Title"); title.setPointerCapture = vi.fn();
    const ptr = (el: Element, type: string, clientY: number) =>
      fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 3, isPrimary: true }));
    ptr(screen.getByRole("button"), "pointerdown", 0); expect(title.setPointerCapture).not.toHaveBeenCalled();
    for (const type of ["pointercancel", "pointerup"]) {
      ptr(title, "pointerdown", 20); ptr(title, "pointermove", 190); ptr(title, type, 190);
      expect(dialog.close).toHaveBeenCalledTimes(type === "pointercancel" ? 0 : 1);
    }
  });
});
describe("Round 3 live actions", () => {
  const recipe = {
    revisionId: "abc", name: "Rice bowl", publicationState: "published", servings: 2,
    source: { rightsKind: "original" }, eligibility: { status: "eligible" },
    ingredients: [{ seq: 1, name: "Rice", quantity: 100, grams: 100, unit: "g", required: true },
      { seq: 2, name: "Carrot", quantity: 40, grams: 40, unit: "g", required: true },
      { seq: 3, name: "Basil", quantity: 6, grams: 6, unit: "g", required: false }],
  } as RecipeCandidate;
  const openBasket = () => {
    const add = vi.fn(async () => {}), p = [{ name: "Rice", confirmedGrams: 110 } as PantryItem];
    render(<><BasketLink recipe={recipe} /><Basket lines={[]} pantry={p} add={add} /></>);
    fireEvent.click(screen.getByRole("link", { name: "Review basket" })); return add;
  };
  beforeEach(() => switchAccount("12345678-aaaa-4000-8111-123456789012"));
  it("stages basket, recalculates servings, and handles Avoid/account switch/blocked sources", async () => {
    const add = openBasket(); expect(txt(/Rice · 50 g · In pantry/)).toBeTruthy();
    tap("More servings"); expect(add).not.toHaveBeenCalled();
    tap("Add 1 to list"); expect(add).toHaveBeenCalledWith(["Carrot · 40 g"]);
    await waitFor(() => noTxt("2 servings")); cleanup();
    const guarded = openBasket();
    act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: "Rice" })); });
    expect(screen.getByRole("alert").textContent).toContain("rules changed"); noTxt("Add 1 to list");
    switchAccount("other-account"); noTxt("Rice bowl"); expect(guarded).not.toHaveBeenCalled(); cleanup();
    render(<><BasketLink recipe={{ ...recipe, eligibility: { status: "blocked", reasons: [] } }} />
      <BasketLink recipe={{ ...recipe, source: { ...recipe.source, rightsKind: "link_only" } }} /></>);
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("shows FirstRun once per account and never sends detached AskDash source", async () => {
    const first = render(<FirstRun><p>Profile step</p></FirstRun>);
    tap("Get started"); tap("Set my goal"); expect(txt("Profile step")).toBeTruthy(); first.unmount();
    render(<FirstRun><p>Continue profile</p></FirstRun>); expect(txt("Continue profile")).toBeTruthy();
    switchAccount("other-account"); expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy(); cleanup();
    const send = vi.fn(); function Inbox() { useCoachDockSubmit(send); return null; }
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const ask = render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] }}>
      <AskDash title="Original title" context="Private text" flow="basket" /></CapabilitiesProvider>);
    tap("Ask Dash"); tap("Workout"); expect(txt("Plan a training week")).toBeTruthy();
    tap("Basket"); noTxt("Plan a training week"); tap("Remove source");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "What can I make?" } });
    fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ })); ask.unmount(); render(<Inbox />);
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith("What can I make?"));
  });
  it("supports training preview/undo and hides Lock Screen readings until shown", () => {
    render(<Training source="Hill day" />); fireEvent.click(txt("Plan a training week")); fireEvent.click(txt("4 days"));
    tap("Next training week"); expect(txt("Week 2 of 4")).toBeTruthy();
    tap("Save schedule"); expect(txt("Saved in Train on this device")).toBeTruthy();
    fireEvent.click(txt("Undo")); expect(txt("Save schedule")).toBeTruthy(); cleanup();
    render(<Widgets row={null} sleep={null} minutes={45} protein={98} partial={false} next={null}
      onWater={vi.fn()} onPlan={vi.fn()} onScore={vi.fn()} />);
    tap("Lock Screen preview"); noTxt("98 g"); tap("Show readings"); expect(txt("98 g")).toBeTruthy();
    tap("Hide readings"); noTxt("98 g");
  });
});
describe("nutrition readings", () => {
  it("computes calorie shares and skips missing dates in loggedRange", () => {
    expect([[1440, 98, 172, 40], [0, 0, 0, 0], [108, 9, 9, 4]]
      .map(([kcal, protein, carbs, fat]) => macroShares({ kcal, protein, carbs, fat })))
      .toEqual([[27, 48, 25], [], [34, 33, 33]]);
    const day = { date: "2026-12-12", consumed: { kcal: 800, protein: 33, fat: 12, carbs: 115 },
      extras: [{ nutritionPartial: true }], slots: [] } as unknown as ResolvedDay;
    const live = { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true };
    expect(loggedRange("Week", day, { days: {} } as Store, live))
      .toMatchObject({ count: 1, partial: true, macros: { protein: 33, kcal: 800 } });
    expect(loggedRange("Month", { ...day, extras: [] }, { days: {} } as Store, live).count).toBe(0);
  });
});
