// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ShoppingControls, { defaultShoppingDraft, draftProblem, type ShoppingDraft } from "@/components/ShoppingControls";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { periodDraft, periodPatch } from "@/lib/shopping/validation";

afterEach(cleanup);

function Harness({ initial, onDraft }: { initial: ShoppingDraft; onDraft?: (d: ShoppingDraft) => void }) {
  const [draft, setDraft] = useState(initial);
  return (
    <ShoppingControls
      draft={draft}
      onChange={(next) => { setDraft(next); onDraft?.(next); }}
      onPreview={vi.fn()}
    />
  );
}

describe("JD-009: per-meal diners controls and boundary validation", () => {
  it("renders 'Different for some meals' disclosure behind People with one 44px stepper per covered meal", () => {
    const changes: ShoppingDraft[] = [];
    const base: ShoppingDraft = {
      ...defaultShoppingDraft("2026-12-14", "UTC"),
      people: 2,
      mealCoverage: ["breakfast", "dinner"],
    };

    render(<Harness initial={base} onDraft={(d) => changes.push(d)} />);

    const toggle = screen.getByRole("button", { name: /Different for some meals/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    // One stepper per covered meal (Breakfast and Dinner).
    const moreDinner = screen.getByRole("button", { name: "More diners for Dinner" });
    const fewerBreakfast = screen.getByRole("button", { name: "Fewer diners for Breakfast" });
    expect(moreDinner.className).toContain("btn-md");
    expect(fewerBreakfast.className).toContain("btn-md");

    // Step dinner 2 -> 4 while breakfast stays 2.
    fireEvent.click(moreDinner);
    fireEvent.click(moreDinner);
    expect(changes.at(-1)?.mealPeople).toEqual({ dinner: 4 });
    expect(screen.getByText("1 custom")).toBeTruthy();

    // Step dinner back down to period's people (2) clears the override cleanly.
    const fewerDinner = screen.getByRole("button", { name: "Fewer diners for Dinner" });
    fireEvent.click(fewerDinner);
    fireEvent.click(fewerDinner);
    expect(changes.at(-1)?.mealPeople).toBeUndefined();
  });

  it("opens with saved per-meal diners, enforces 1..30 bounds, and prunes unchecked meals", () => {
    const changes: ShoppingDraft[] = [];
    const base: ShoppingDraft = {
      ...defaultShoppingDraft("2026-12-14", "UTC"),
      people: 2,
      mealCoverage: ["breakfast", "dinner"],
      mealPeople: { breakfast: 1, dinner: 30 },
    };

    render(<Harness initial={base} onDraft={(d) => changes.push(d)} />);

    // Saved overrides open the disclosure automatically so the person sees them.
    const toggle = screen.getByRole("button", { name: /Different for some meals/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect((screen.getByRole("button", { name: "Fewer diners for Breakfast" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "More diners for Dinner" }) as HTMLButtonElement).disabled).toBe(true);

    // Toggling off Dinner prunes its per-meal diners override.
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    expect(changes.at(-1)?.mealCoverage).toEqual(["breakfast"]);
    expect(changes.at(-1)?.mealPeople).toEqual({ breakfast: 1 });
  });

  it("validates optional mealPeople at preview, period CRUD, and draft boundaries with 1..30 integer limits", () => {
    const validDraft = {
      startDate: "2026-12-14", endDate: "2026-12-20", timezone: "UTC", people: 2,
      mealCoverage: ["breakfast", "dinner"], mode: "balanced" as const, effort: "standard" as const,
      maxActiveMinutes: null, variety: "balanced" as const, budgetAmount: null, currency: null,
      locale: null, lockMode: "none" as const,
    };

    // Absent mealPeople stays accepted (backward compatible).
    expect(shoppingPreviewBody.safeParse({ draft: validDraft, basket: [] }).success).toBe(true);
    // Valid per-meal overrides accepted.
    expect(shoppingPreviewBody.safeParse({ draft: { ...validDraft, mealPeople: { dinner: 4, breakfast: 2 } }, basket: [] }).success).toBe(true);
    expect(periodDraft.safeParse({ ...validDraft, mealPeople: { "meal-3": 4 } }).success).toBe(true);
    expect(periodPatch.safeParse({ mealPeople: null }).success).toBe(true);

    // Invalid counts and unknown keys rejected across all boundaries.
    for (const bad of [{ dinner: 0 }, { dinner: -1 }, { dinner: 31 }, { dinner: 2.5 }, { brunch: 2 }]) {
      expect(shoppingPreviewBody.safeParse({ draft: { ...validDraft, mealPeople: bad }, basket: [] }).success).toBe(false);
      expect(periodDraft.safeParse({ ...validDraft, mealPeople: bad }).success).toBe(false);
      expect(periodPatch.safeParse({ mealPeople: bad }).success).toBe(false);
    }

    expect(draftProblem({ ...validDraft, people: 31 })).toBe("People can be at most 30.");
    expect(draftProblem({ ...validDraft, mealPeople: { dinner: 31 } })).toMatch(/1 to 30/);
    expect(draftProblem({ ...validDraft, mealPeople: { dinner: 0 } })).toMatch(/1 to 30/);
    expect(draftProblem({ ...validDraft, mealPeople: { dinner: 4 } })).toBeNull();
  });
});
