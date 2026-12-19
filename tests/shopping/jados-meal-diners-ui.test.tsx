// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingControls, { defaultShoppingDraft, draftProblem, type ShoppingDraft } from "@/components/ShoppingControls";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";
import { BASE_DRAFT } from "./_s1_fixtures";

afterEach(cleanup);

function Harness({ initial, onDraft }: { initial: ShoppingDraft; onDraft?: (d: ShoppingDraft) => void }) {
  const [draft, setDraft] = useState(initial);
  return <ShoppingControls draft={draft} onChange={(next) => { setDraft(next); onDraft?.(next); }} onPreview={vi.fn()} />;
}

describe("JD-009: per-meal diners controls and boundary validation", () => {
  it("renders 'Different for some meals' disclosure behind People with one 44px stepper per covered meal", () => {
    const changes: ShoppingDraft[] = [];
    const base: ShoppingDraft = {
      ...defaultShoppingDraft("2026-12-14", "UTC"), people: 2, mealCoverage: ["breakfast", "dinner"],
    };
    render(<Harness initial={base} onDraft={(d) => changes.push(d)} />);
    const toggle = screen.getByRole("button", { name: /Different for some meals/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    const moreDinner = screen.getByRole("button", { name: "More diners for Dinner" });
    const fewerBreakfast = screen.getByRole("button", { name: "Fewer diners for Breakfast" });
    expect([moreDinner.className, fewerBreakfast.className].every((c) => c.includes("btn-md"))).toBe(true);

    fireEvent.click(moreDinner);
    fireEvent.click(moreDinner);
    expect(changes.at(-1)?.mealPeople).toEqual({ dinner: 4 });
    expect(screen.getByText("1 custom")).toBeTruthy();

    const fewerDinner = screen.getByRole("button", { name: "Fewer diners for Dinner" });
    fireEvent.click(fewerDinner);
    fireEvent.click(fewerDinner);
    expect(changes.at(-1)?.mealPeople).toBeUndefined();
  });

  it("opens with saved overrides, enforces 1..30 bounds, prunes unchecked meals, and validates boundaries", () => {
    const changes: ShoppingDraft[] = [];
    const base: ShoppingDraft = {
      ...defaultShoppingDraft("2026-12-14", "UTC"), people: 2,
      mealCoverage: ["breakfast", "dinner"], mealPeople: { breakfast: 1, dinner: 30 },
    };
    render(<Harness initial={base} onDraft={(d) => changes.push(d)} />);
    expect(screen.getByRole("button", { name: /Different for some meals/i }).getAttribute("aria-expanded")).toBe("true");
    expect((screen.getByRole("button", { name: "Fewer diners for Breakfast" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "More diners for Dinner" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    expect(changes.at(-1)).toMatchObject({ mealCoverage: ["breakfast"], mealPeople: { breakfast: 1 } });

    const valid = { ...BASE_DRAFT, mealCoverage: ["breakfast", "dinner"], budgetAmount: null, currency: null, locale: null };
    expect([
      shoppingPreviewBody.safeParse({ draft: valid, basket: [] }).success,
      shoppingPreviewBody.safeParse({ draft: { ...valid, mealPeople: { dinner: 4, breakfast: 2 } }, basket: [] }).success,
      periodDraft.safeParse({ ...valid, mealPeople: { "meal-3": 4 } }).success,
      periodPatch.safeParse({ mealPeople: null }).success,
    ]).toEqual([true, true, true, true]);
    for (const bad of [{ dinner: 0 }, { dinner: -1 }, { dinner: 31 }, { dinner: 2.5 }, { brunch: 2 }]) {
      expect([
        shoppingPreviewBody.safeParse({ draft: { ...valid, mealPeople: bad }, basket: [] }).success,
        periodDraft.safeParse({ ...valid, mealPeople: bad }).success,
        periodPatch.safeParse({ mealPeople: bad }).success,
      ]).toEqual([false, false, false]);
    }
    expect(draftProblem({ ...valid, people: 31 })).toBe("People can be at most 30.");
    expect(draftProblem({ ...valid, mealPeople: { dinner: 31 } })).toMatch(/1 to 30/);
    expect(draftProblem({ ...valid, mealPeople: { dinner: 0 } })).toMatch(/1 to 30/);
    expect(draftProblem({ ...valid, mealPeople: { dinner: 4 } })).toBeNull();
  });
});
