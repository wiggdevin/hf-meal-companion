// @vitest-environment jsdom
/** Rule codes are never shown as they are stored. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import NoteSheet from "@/components/NoteSheet";
import VerdictTags from "@/components/ui/VerdictTags";
import type { LoggedFood } from "@/lib/types";

afterEach(cleanup);
const FLAGS = ["avoid_list", "contains_dairy", "dairy", "fish_seafood", "tree_nut"];
const WORDS = "your Avoid list, dairy, fish or seafood, tree nut";
const entry = (over: Partial<LoggedFood> = {}) => ({ id: "e", name: "Bowl", qty: 1, portionLabel: "1 bowl", at: "2026-12-01T12:00:00.000Z",
  macros: { kcal: 100, protein: 1, carbs: 1, fat: 1 }, flags: FLAGS, ...over }) as LoggedFood;

it("words a result's tag", () => {
  render(<VerdictTags offPlan={FLAGS} />);
  expect(screen.getByText(`off-plan: ${WORDS}`)).toBeTruthy();
});

it.each([["a food", {}], ["a meal", { items: [{ id: "i", name: "Feta", qty: 1, unit: "portion", portionLabel: "slice",
  macros: { kcal: 100, protein: 1, carbs: 1, fat: 1 } }] }]])("words the note of %s", (_, over) => {
  render(<NoteSheet title="Bowl" note="" entry={entry(over as Partial<LoggedFood>)} onSave={() => {}} onClose={() => {}} />);
  expect(document.body.textContent).toContain(`off-plan: ${WORDS}`);
  expect(document.body.textContent).not.toMatch(/avoid_list|contains_/);
});
