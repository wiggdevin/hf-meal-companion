// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApplyResult } from "@/lib/coach/apply-shared";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import type { DocumentPlanResult } from "@/lib/plan/document-types";

const applyCoachAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coach/apply-client", () => ({ applyCoachAction, ACTION_TIMEOUT_REASON: "timeout" }));
import DocumentPlan from "@/components/plan/DocumentPlan";
import { usePlaceSlot } from "@/components/plan/usePlaceSlot";

const ACTION = { kind: "set_slot_meal", actionId: "a1", flagged: false, date: "2026-10-04", slot: "meal-2", items: [] } as never;
const deferred = <T,>() => { let resolve!: (v: T) => void; return { promise: new Promise<T>((r) => { resolve = r; }), resolve }; };
const mount = (account = currentAccountOrNull) => {
  const onPlaced = vi.fn(), onClose = vi.fn(), onError = vi.fn();
  return { ...renderHook(() => usePlaceSlot({ tz: "UTC", account, onPlaced, onClose, onError })), onPlaced, onClose, onError };
};
beforeEach(() => { unbindAccount(); bindAccount("user-a"); applyCoachAction.mockReset(); });
afterEach(cleanup);
describe("usePlaceSlot and DocumentPlan Use button", () => {
  it("deduplicates same-tick calls, allows retry, closes on account switch and disables while saving", async () => {
    const pending = deferred<ApplyResult>(); applyCoachAction.mockReturnValueOnce(pending.promise);
    const first = mount();
    await act(async () => { void first.result.current.place(ACTION, "Eggs", null);
      void first.result.current.place(ACTION, "Eggs", null); });
    expect(applyCoachAction).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ status: "applied" } as ApplyResult); });
    await act(async () => { await first.result.current.place(ACTION, "Eggs", null); });
    expect([first.onPlaced.mock.calls.length, applyCoachAction.mock.calls.length]).toEqual([1, 1]);
    applyCoachAction.mockReset().mockResolvedValueOnce({ status: "failed", reason: "Nope" })
      .mockResolvedValueOnce({ status: "applied" });
    const retry = mount();
    await act(async () => { await retry.result.current.place(ACTION, "Eggs", null); });
    expect(retry.onError).toHaveBeenLastCalledWith("Nope");
    await act(async () => { await retry.result.current.place(ACTION, "Eggs", null); });
    expect([applyCoachAction.mock.calls.length, retry.onPlaced.mock.calls.length]).toEqual([2, 1]);
    applyCoachAction.mockReset(); const opened = currentAccountOrNull(), stale = mount(() => opened);
    bindAccount("user-b"); await act(async () => { await stale.result.current.place(ACTION, "Eggs", null); });
    expect([applyCoachAction.mock.calls.length, stale.onClose.mock.calls.length]).toEqual([0, 1]);
    const plan: DocumentPlanResult = { kind: "meal_plan", title: "Week",
      days: [{ label: "Mon", meals: [{ name: "Lunch", time: "12:00", foods: [] }] }],
      match: { day: 0, meal: 0, title: "Lunch", items: [{ name: "Rice", grams: 150 }],
        totals: { kcal: 200, protein: 4, carbs: 44, fat: 1 }, left: [] } } as never;
    const onUse = vi.fn(); render(<DocumentPlan result={plan} label="Meal 2" busy={false} placing onUse={onUse} />);
    const button = screen.getByRole("button", { name: "Use for this meal" }) as HTMLButtonElement;
    fireEvent.click(button);
    expect([button.getAttribute("aria-busy"), button.disabled, onUse.mock.calls.length]).toEqual(["true", true, 0]);
  });
});
