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

const recipe = {
  revisionId: "abc", name: "Rice bowl", publicationState: "published", servings: 2,
  source: { rightsKind: "original" }, eligibility: { status: "eligible" },
  ingredients: [
    { seq: 1, name: "Rice", quantity: 100, grams: 100, unit: "g", required: true },
    { seq: 2, name: "Carrot", quantity: 40, grams: 40, unit: "g", required: true },
    { seq: 3, name: "Basil", quantity: 6, grams: 6, unit: "g", required: false },
  ],
} as RecipeCandidate;

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("12345678-aaaa-4000-8111-123456789012"));
});
afterEach(() => {
  cleanup();
  clearCoachDockText();
  unbindAccount();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Round 3 live actions", () => {
  function openBasket() {
    const add = vi.fn(async () => {});
    render(<><BasketLink recipe={recipe} /><Basket lines={[]} pantry={[{ name: "Rice", confirmedGrams: 110 } as PantryItem]} add={add} /></>);
    fireEvent.click(screen.getByRole("link", { name: "Review basket" }));
    return add;
  }

  it("stages a recipe, recalculates servings and saves only checked amounts", async () => {
    const add = openBasket();
    expect(screen.getByText(/Rice · 50 g · In pantry/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More servings" }));
    expect(add).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add 1 to list" }));
    expect(add).toHaveBeenCalledWith(["Carrot · 40 g"]);
    await waitFor(() => expect(screen.queryByText("2 servings")).toBeNull());
  });

  it("stops a staged recipe after Avoid changes and discards the draft across accounts", () => {
    const add = openBasket();
    act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: "Rice" })); });
    expect(screen.getByRole("alert").textContent).toContain("rules changed");
    expect(screen.queryByText("Add 1 to list")).toBeNull();
    act(() => { unbindAccount(); markAccountReady(bindAccount("other-account")); });
    expect(screen.queryByText("Rice bowl")).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it("does not offer a basket for blocked or link-only source material", () => {
    render(<><BasketLink recipe={{ ...recipe, eligibility: { status: "blocked", reasons: [] } }} />
      <BasketLink recipe={{ ...recipe, source: { ...recipe.source, rightsKind: "link_only" } }} /></>);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows onboarding once per account and leaves the existing form accessible", () => {
    const first = render(<FirstRun><p>Profile step</p></FirstRun>);
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    fireEvent.click(screen.getByRole("button", { name: "Set my goal" }));
    expect(screen.getByText("Profile step")).toBeTruthy();
    first.unmount();
    render(<FirstRun><p>Continue profile</p></FirstRun>);
    expect(screen.getByText("Continue profile")).toBeTruthy();
    act(() => { unbindAccount(); markAccountReady(bindAccount("other-account")); });
    expect(screen.getByRole("button", { name: "Get started" })).toBeTruthy();
  });

  it("never sends a detached post with a question", async () => {
    const send = vi.fn();
    function Inbox() { useCoachDockSubmit(send); return null; }
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const ask = render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] }}>
      <AskDash title="Original title" context="Private text" flow="basket" />
    </CapabilitiesProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Ask Dash" }));
    fireEvent.click(screen.getByRole("button", { name: "Workout" }));
    expect(screen.getByText("Plan a training week")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Basket" }));
    expect(screen.queryByText("Plan a training week")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove source" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "What can I make?" } });
    fireEvent.click(screen.getByRole("link", { name: /Send to Dash/ }));
    ask.unmount();
    render(<Inbox />);
    await waitFor(() => expect(send).toHaveBeenCalledWith("What can I make?"));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("previews four weeks, allows a replacement, and can undo without logging a session", () => {
    render(<Training source="Hill day" />);
    fireEvent.click(screen.getByText("Plan a training week"));
    fireEvent.click(screen.getByText("4 days"));
    fireEvent.click(screen.getByRole("button", { name: "Next training week" }));
    expect(screen.getByText("Week 2 of 4")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save schedule" }));
    expect(screen.getByText("Saved in Train on this device")).toBeTruthy();
    fireEvent.click(screen.getByText("Undo"));
    expect(screen.getByText("Save schedule")).toBeTruthy();
  });

  it("keeps readings hidden in the Lock Screen preview until explicitly shown", () => {
    render(<Widgets row={null} minutes={45} protein={98} partial={false} next={null}
      onWater={vi.fn()} onPlan={vi.fn()} onScore={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Lock Screen preview" }));
    expect(screen.queryByText("98 g")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show readings" }));
    expect(screen.getByText("98 g")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide readings" }));
    expect(screen.queryByText("98 g")).toBeNull();
  });
});

describe("nutrition readings", () => {
  it("rounds the calorie shares to a full circle and leaves empty readings blank", () => {
    expect(macroShares({ kcal: 1440, protein: 98, carbs: 172, fat: 40 })).toEqual([27, 48, 25]);
    expect(macroShares({ kcal: 0, protein: 0, carbs: 0, fat: 0 })).toEqual([]);
    expect(macroShares({ kcal: 108, protein: 9, carbs: 9, fat: 4 })).toEqual([34, 33, 33]);
  });
  it("does not average missing dates as zero and carries through partial nutrition", () => {
    const day = { date: "2026-12-12", consumed: { kcal: 800, protein: 33, fat: 12, carbs: 115 },
      extras: [{ nutritionPartial: true }], slots: [] } as unknown as ResolvedDay;
    const store = { days: {} } as Store;
    const live = { accepted: null, recipeAccessEnabled: false, ruleReviewReady: true };
    const range = loggedRange("Week", day, store, live);
    expect(range).toMatchObject({ count: 1, partial: true, macros: { protein: 33, kcal: 800 } });
    expect(loggedRange("Month", { ...day, extras: [] }, store, live).count).toBe(0);
  });
});
