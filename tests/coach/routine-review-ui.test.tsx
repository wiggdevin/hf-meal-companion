// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, expect, it, vi } from "vitest";
import CoachActionCard from "@/components/CoachActionCard";
import type { CoachAction } from "@/lib/coach/actions";
import { initialChatState, nextChatState } from "@/lib/coach/chat-state";
import { bindAccount, unbindAccount } from "@/lib/device/account";

afterEach(() => { cleanup(); unbindAccount(); });

it("shows the meal date and private pickup as two dismissible proposals with no save or undo", () => {
  localStorage.clear();
  bindAccount("user-a");
  const date = "2026-11-15", onConfirm = vi.fn(), onDismiss = vi.fn();
  const actions: CoachAction[] = [
    { kind: "set_day_type", dates: [date], dayAs: "rest", actionId: "day", flagged: [], reviewWithRoutine: true },
    { kind: "routine_change", date, step: "remove_pickup", name: "Sample", issued: date, expected: "planned", actionId: "pickup", flagged: [] },
  ];
  const state = nextChatState(initialChatState("thread"), { type: "turn", response: {
    threadId: "thread", actions, suggestions: [], draft: null, deflected: false, toolsUsed: [],
    model: { provider: "openrouter", modelId: "test" }, messages: [{ id: "reply", role: "assistant", content: "Review both.", seq: 2 }],
  } });
  render(<MotionConfig reducedMotion="always">{state.actions.map(({ action, status }) =>
    <CoachActionCard key={action.actionId} action={action} status={status} canUndo={false}
      onUndo={() => {}} onConfirm={onConfirm} onDismiss={() => onDismiss(action.actionId)} />)}</MotionConfig>);
  expect(screen.getByText("Use rest-day meals for Sun, Nov 15")).toBeTruthy();
  expect(screen.getByText(/Remove from private pickups/)).toBeTruthy();
  expect(screen.getAllByText("Waiting for you")).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Confirm" })).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  for (const button of screen.getAllByRole("button", { name: "Dismiss" })) fireEvent.click(button);
  expect(onDismiss.mock.calls).toEqual([["day"], ["pickup"]]);
  expect(onConfirm).not.toHaveBeenCalled();
});

it("renders workout-only rest copy when keepMeals is set and preserves pending state across reload", () => {
  localStorage.clear();
  bindAccount("user-a");
  const date = "2026-11-15", onConfirm = vi.fn(), onDismiss = vi.fn();
  const action: CoachAction = {
    kind: "routine_change", date, step: "rest", name: "Easy run", issued: date, expected: "Easy run",
    keepMeals: true, actionId: "rest-only", flagged: [],
  };
  const state = nextChatState(initialChatState("thread"), { type: "turn", response: {
    threadId: "thread", actions: [action], suggestions: [], draft: null, deflected: false, toolsUsed: [],
    model: { provider: "openrouter", modelId: "test" }, messages: [{ id: "reply", role: "assistant", content: "Review.", seq: 2 }],
  } });
  // Simulate reload restore: proposed cards stay proposed, never auto-applied.
  const restored = nextChatState(initialChatState("thread"), { type: "restore", messages: state.messages, actions: state.actions });
  expect(restored.actions.map((a) => a.status)).toEqual(["proposed"]);
  render(<MotionConfig reducedMotion="always">{restored.actions.map(({ action: a, status }) =>
    <CoachActionCard key={a.actionId} action={a} status={status} canUndo={false}
      onUndo={() => {}} onConfirm={onConfirm} onDismiss={() => onDismiss(a.actionId)} />)}</MotionConfig>);
  expect(screen.getByText(/Rest workout only \(keep current meals\)/)).toBeTruthy();
  expect(screen.getByText(/Applies to your workout only\. Your meal days stay unchanged/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  expect(onConfirm).not.toHaveBeenCalled();
});
