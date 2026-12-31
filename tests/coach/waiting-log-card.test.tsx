// @vitest-environment jsdom
/** The card of a log that waits: what would be saved is on it, and only Confirm saves it. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoachActionCard, { type CoachActionStatus } from "@/components/CoachActionCard";
import type { CoachAction } from "@/lib/coach/actions";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const item = (name: string, grams: number, kcalPer100g: number, verdict: string) => ({ name, grams, kcalPer100g, verdict,
  foodRefId: crypto.randomUUID(), catalogFoodRevisionId: 1, proteinPer100g: 5, carbsPer100g: 10, fatPer100g: 3 });
const LOG = { kind: "log_meal", actionId: "w1", date: "2026-11-15", slot: "snack", at: "08:00", title: "Overnight oats", confirm: true,
  flagged: ["milk"], items: [item("rolled oats", 50, 380, "unverified"), item("milk", 150, 60, "blocked")] } as unknown as CoachAction;
const onConfirm = vi.fn(), onDismiss = vi.fn();
const card = (status: CoachActionStatus) => render(<MotionConfig reducedMotion="always">
  <CoachActionCard action={LOG} status={status} canUndo={false} onUndo={() => {}} onConfirm={onConfirm} onDismiss={onDismiss} /></MotionConfig>);
const says = (text: string | RegExp) => expect(screen.queryAllByText(text).length, String(text)).toBeGreaterThan(0);
beforeEach(() => { localStorage.clear(); bindAccount("user-a"); vi.clearAllMocks(); });
afterEach(() => { cleanup(); unbindAccount(); });

it("shows the meal, the time, each food with its amount, and the marks, and does not say that it is logged", () => {
  card("proposed");
  for (const text of ["Confirm this change?", "Log a snack: Overnight oats", "Sun, Nov 15 at 08:00", "rolled oats · 50 g", "milk · 150 g", "Marked off-plan: milk",
    "rolled oats: not verified. Check the label.", "Nothing has changed yet."]) says(text);
  expect(screen.queryByText(/^Logged/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" })); fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect([onConfirm.mock.calls.length, onDismiss.mock.calls.length]).toEqual([1, 1]);
});
it("says that nothing was logged once it is dismissed", () => {
  card("dismissed"); says("Nothing was changed."); expect(screen.queryByText(/^Logged/)).toBeNull();
});
