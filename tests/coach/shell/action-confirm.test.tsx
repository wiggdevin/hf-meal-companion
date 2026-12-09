// @vitest-environment jsdom

/**
 * F-119 (owner decision 2026-12-08), end to end through the coach screen: an action that removes
 * food-safety protection is shown as a proposal card and applied only after the user taps Confirm,
 * once; Dismiss never applies it. Every other action applies on its own.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnResponse } from "@/lib/coach/types";

const mocks = vi.hoisted(() => ({
  applyCoachAction: vi.fn(),
  postTurn: vi.fn(),
}));

vi.mock("@/lib/coach-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach-client")>(),
  fetchOlder: vi.fn(),
  getThread: vi.fn(),
  postTurn: mocks.postTurn,
  readCache: () => ({ messages: [], actions: [] }),
  writeCache: vi.fn(),
}));

vi.mock("@/lib/coach/apply-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/apply-client")>(),
  applyCoachAction: mocks.applyCoachAction,
}));

const PEANUT = "11111111-1111-4111-8111-111111111111";
const peanut = { name: "Peanuts, roasted", foodRefId: PEANUT, catalogFoodRevisionId: 1,
  kcalPer100g: 585, proteinPer100g: 24, carbsPer100g: 21, fatPer100g: 50 };

const GATED: CoachAction[] = [
  { actionId: "g1", kind: "remove_from_avoid", flagged: [], verdict: "blocked", ...peanut },
  { actionId: "g2", kind: "add_to_eats", flagged: ["Peanuts, roasted"], verdict: "blocked", ...peanut },
  { actionId: "g3", kind: "add_to_eats", flagged: [], verdict: "unverified", ...peanut },
] as CoachAction[];

const AUTO: CoachAction[] = [
  { actionId: "a1", kind: "move_slot", date: "2026-12-08", slot: "meal-3", time: "19:30", flagged: [] },
  { actionId: "a2", kind: "set_targets", dayType: "both", kcal: 1000, proteinG: 50, flagged: [] },
  { actionId: "a3", kind: "update_profile", weightKg: 50, trainingWeekdays: [1, 3], flagged: [] },
  { actionId: "a4", kind: "delete_entry", entryId: "e1", what: "breakfast", flagged: [] },
] as CoachAction[];

function turnWith(action: CoachAction): CoachTurnResponse {
  return {
    threadId: "4f1b1a2c-0000-4000-8000-000000000001", suggestions: [], actions: [action],
    draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" },
    messages: [{ id: "assistant-2", role: "assistant", content: "Here is the change.", seq: 2 }],
  };
}

function renderShell() {
  render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("go")}>Ask</button>} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
}

beforeEach(() => {
  unbindAccount(); bindAccount("user-1");
  mocks.applyCoachAction.mockResolvedValue({ status: "applied", token: { kind: "x" } });
});

afterEach(() => {
  cleanup();
  mocks.applyCoachAction.mockReset();
  mocks.postTurn.mockReset();
});

describe("coach screen: gated actions need a Confirm tap", () => {
  it.each(GATED.map((action) => [action.kind, action] as const))(
    "%s is not applied on delivery; Confirm applies it once", async (_kind, action) => {
      mocks.postTurn.mockResolvedValue(turnWith(action));
      renderShell();
      const confirm = await screen.findByRole("button", { name: "Confirm" });
      expect(screen.getByText("Nothing has changed yet.")).toBeTruthy();
      // Give the apply effect every chance to run on its own.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mocks.applyCoachAction).not.toHaveBeenCalled();

      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await screen.findByText("Done");
      expect(mocks.applyCoachAction).toHaveBeenCalledOnce();
      const [applied, ctx] = mocks.applyCoachAction.mock.calls[0];
      expect(applied.actionId).toBe(action.actionId);
      expect(ctx).toMatchObject({ confirmed: true });
      expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    });

  it.each(GATED.map((action) => [action.kind, action] as const))(
    "%s dismissed is never applied", async (_kind, action) => {
      mocks.postTurn.mockResolvedValue(turnWith(action));
      renderShell();
      fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
      await screen.findByText("Dismissed");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mocks.applyCoachAction).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    });

  it("a proposal says what Confirm would take away", async () => {
    mocks.postTurn.mockResolvedValue(turnWith(GATED[1]));
    renderShell();
    await screen.findByRole("button", { name: "Confirm" });
    expect(screen.getByText("Adding Peanuts, roasted to your Favored list")).toBeTruthy();
    expect(screen.getByText("Peanuts, roasted is on your Avoid list. Confirming takes it off.")).toBeTruthy();
  });

  it.each(AUTO.map((action) => [action.kind, action] as const))(
    "%s applies without a tap", async (_kind, action) => {
      mocks.postTurn.mockResolvedValue(turnWith(action));
      renderShell();
      await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledOnce());
      expect(mocks.applyCoachAction.mock.calls[0][1].confirmed).toBeUndefined();
      expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    });

  it("an apply that finds the food on Avoid now asks the user instead of failing", async () => {
    mocks.applyCoachAction.mockResolvedValueOnce({ status: "failed", askConfirm: true,
      reason: "Peanuts, roasted is on your Avoid list now." });
    mocks.postTurn.mockResolvedValue(turnWith({ ...GATED[1], actionId: "late", verdict: "allowed", flagged: [] } as CoachAction));
    renderShell();
    const confirm = await screen.findByRole("button", { name: "Confirm" });
    expect(screen.getByText("Peanuts, roasted is on your Avoid list now.")).toBeTruthy();
    fireEvent.click(confirm);
    await screen.findByText("Done");
    expect(mocks.applyCoachAction).toHaveBeenCalledTimes(2);
    expect(mocks.applyCoachAction.mock.calls[1][1]).toMatchObject({ confirmed: true });
  });
});
