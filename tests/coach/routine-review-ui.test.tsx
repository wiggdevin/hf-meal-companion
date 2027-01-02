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
