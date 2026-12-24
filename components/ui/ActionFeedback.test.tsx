// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { clickBtn, deferred, flush, role } from "@/tests/helpers/coloc/components/ui/_test-helpers";

const runHook = () => renderHook(() => useActionFeedback()).result;
const fail = (message: string, queue = false) =>
  [async () => { throw new Error("offline"); }, { kind: "commit" as const, queue, failureMessage: message }] as const;
const vib = () => window.navigator.vibrate as ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers(); Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vi.fn(() => true) });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("useActionFeedback and ActionFeedbackToast", () => {
  it("confirms commit for 1.6s with haptic, keeps Undo/notice toast, handles failure, coalesces, and keeps change 4s", async () => {
    const op = deferred<string>(), r = runHook(); let settled!: Promise<unknown>;
    act(() => { settled = r.current.run(() => op.promise, { kind: "commit", successMessage: "Message sent." }); });
    expect([r.current.phase, r.current.controlProps["aria-busy"], r.current.controlProps["data-feedback-state"]])
      .toEqual(["pending", true, "pending"]);
    await act(async () => { op.resolve("saved"); await settled; });
    expect([r.current.phase, r.current.notice, vib().mock.calls.length]).toEqual(["success", null, 1]);
    act(() => vi.advanceTimersByTime(1_599)); expect(r.current.phase).toBe("success");
    act(() => vi.advanceTimersByTime(1)); expect(r.current.phase).toBe("idle");
    await act(async () => {
      await r.current.run(async () => "ok", { kind: "commit", successMessage: "Removed.", undo: { action: () => {} } });
    });
    expect(r.current.notice).toMatchObject({ message: "Removed.", action: { label: "Undo" } });
    act(() => vi.advanceTimersByTime(6_000));
    await act(async () => { await r.current.run(async () => "ok", { kind: "commit", successMessage: "Sent.", confirm: "notice" }); });
    expect(r.current.notice?.message).toBe("Sent.");

    vib().mockClear();
    let outcome!: Awaited<ReturnType<typeof r.current.run>>;
    await act(async () => { outcome = await r.current.run(...fail("That did not send. Try again.")); });
    expect([outcome.ok, r.current.phase, vib().mock.calls.length, r.current.notice])
      .toEqual([false, "failed", 0, { tone: "error", message: "That did not send. Try again." }]);
    act(() => vi.advanceTimersByTime(5_000));
    expect([r.current.phase, r.current.notice?.message]).toEqual(["idle", "That did not send. Try again."]);

    const op2 = deferred<string>(), perform = vi.fn(() => op2.promise); let p1!: Promise<unknown>, p2!: Promise<unknown>;
    act(() => {
      p1 = r.current.run(perform, { kind: "commit", successMessage: "Saved." });
      p2 = r.current.run(perform, { kind: "commit", successMessage: "Saved." });
    });
    expect(p1).toBe(p2); await act(async () => { await Promise.resolve(); });
    expect([perform.mock.calls.length, r.current.controlProps.disabled]).toEqual([1, true]);
    await act(async () => { op2.resolve("saved"); await Promise.all([p1, p2]); });
    expect(vib()).toHaveBeenCalledTimes(1); act(() => vi.advanceTimersByTime(2_000)); expect(r.current.phase).toBe("idle");

    vib().mockClear();
    await act(async () => {
      await r.current.run(async () => "saved", { kind: "change", successMessage: "Meal changed.",
        undo: { label: "Undo", action: vi.fn() } });
    });
    expect([r.current.phase, r.current.controlProps["data-feedback-state"], r.current.notice?.action?.label, vib().mock.calls.length])
      .toEqual(["changed", "changed", "Undo", 0]);
    act(() => vi.advanceTimersByTime(3_999)); expect(r.current.phase).toBe("changed");
    act(() => vi.advanceTimersByTime(1)); expect(r.current.phase).toBe("idle");
  });

  it("lights only keyed control, preserves queued errors across Undo/timers/toast Undo, and drops stale writes", async () => {
    const op = deferred(), r = runHook(); let settled!: Promise<unknown>;
    act(() => { settled = r.current.run(() => op.promise, { kind: "commit", key: "eaten:meal-1" }); });
    expect([r.current.controlPropsFor("eaten:meal-1")["data-feedback-state"],
      r.current.controlPropsFor("eaten:meal-2")["data-feedback-state"], r.current.phaseFor("eaten:meal-1"),
      r.current.phaseFor("eaten:meal-2"), r.current.controlPropsFor("eaten:meal-2").disabled])
      .toEqual(["pending", undefined, "pending", "idle", true]);
    await act(async () => { op.resolve(); await settled; });
    expect([r.current.controlPropsFor("eaten:meal-1")["data-feedback-state"],
      r.current.controlPropsFor("eaten:meal-2")["data-feedback-state"],
      r.current.controlPropsFor("eaten:meal-2").disabled, r.current.controlPropsFor("eaten:meal-2").className])
      .toEqual(["success", undefined, false, r.current.controlProps.className]);

    vib().mockClear(); const second = deferred(); let r1!: Promise<unknown>, r2!: Promise<unknown>;
    act(() => {
      r1 = r.current.run(...fail("First did not save.", true));
      r2 = r.current.run(() => second.promise, { kind: "commit", queue: true, successMessage: "Second saved." });
    });
    await act(async () => { await r1; await flush(); });
    expect([r.current.phase, r.current.notice]).toEqual(["pending", { tone: "error", message: "First did not save." }]);
    await act(async () => { second.resolve(); await r2; });
    expect([r.current.phase, vib().mock.calls.length]).toEqual(["success", 1]);
    act(() => vi.advanceTimersByTime(30_000));
    expect(r.current.notice).toMatchObject({ tone: "error", message: "First did not save." });

    const undo = vi.fn();
    act(() => {
      r1 = r.current.run(...fail("First did not save.", true));
      r2 = r.current.run(async () => "ok", { kind: "commit", queue: true, successMessage: "Second saved.", undo: { action: undo } });
    });
    await act(async () => { await r1; await r2; });
    expect(r.current.notice).toMatchObject({ tone: "error", message: "First did not save. Second saved.", action: { label: "Undo" } });
    act(() => { r.current.notice?.action?.action(); });
    expect([undo.mock.calls.length, r.current.notice]).toEqual([1, { tone: "error", message: "First did not save." }]);
    act(() => vi.advanceTimersByTime(35_000));
    expect(r.current.notice).toEqual({ tone: "error", message: "First did not save." });

    const clean = runHook();
    await act(async () => { await clean.current.run(async () => "ok", { kind: "change", successMessage: "First changed." }); });
    const nextOp = deferred(); let nextRun!: Promise<unknown>;
    act(() => { nextRun = clean.current.run(() => nextOp.promise, { kind: "change", queue: true }); });
    expect(clean.current.notice).toBeNull();
    await act(async () => { await flush(); nextOp.resolve(); await nextRun; });

    const tUndo = vi.fn();
    function Host() {
      const fb = useActionFeedback();
      return <>
        <button type="button" onClick={() => {
          void fb.run(...fail("First did not save.", true));
          void fb.run(async () => "ok", { kind: "commit", queue: true, successMessage: "Second saved.", undo: { action: tUndo } });
        }}>go</button>
        <button type="button" onClick={() => {
          void fb.run(async () => "ok", { kind: "commit", queue: true, successMessage: "Third saved.", undo: { action: tUndo } });
        }}>again</button>
        <ActionFeedbackToast notice={fb.notice} onDismiss={fb.dismiss} />
      </>;
    }
    render(<Host />);
    await act(async () => { fireEvent.click(screen.getByText("go")); await flush(10); });
    await act(async () => { fireEvent.click(screen.getByText("again")); await flush(10); });
    expect(screen.getByText("First did not save. Third saved.")).toBeTruthy(); act(() => { clickBtn("Undo"); });
    expect([tUndo.mock.calls.length, Boolean(screen.getByText("First did not save."))]).toEqual([1, true]);

    const sr = runHook(); vib().mockClear(); let gone = false; const sop = deferred(); let ss!: Promise<unknown>;
    act(() => {
      ss = sr.current.run(() => sop.promise, { kind: "commit", key: "meal:meal-1", successMessage: "Saved.", stale: () => gone });
    });
    await act(async () => { await Promise.resolve(); }); gone = true;
    await act(async () => { sop.reject(new Error("old account")); await ss; });
    expect([sr.current.notice, sr.current.phase]).toEqual([null, "idle"]);
    await act(async () => { await sr.current.run(async () => "ok", { kind: "commit", successMessage: "Saved.", stale: () => true }); });
    expect([sr.current.notice, vib().mock.calls.length]).toEqual([null, 0]);
    const first = deferred(); gone = false; const s2 = vi.fn(async () => "wrote under next account");
    let sr1!: ReturnType<typeof sr.current.run<void>>, sr2!: ReturnType<typeof sr.current.run<string>>;
    act(() => {
      sr1 = sr.current.run(() => first.promise, { kind: "commit", queue: true, key: "eaten:meal-1" });
      sr2 = sr.current.run(s2, { kind: "commit", queue: true, key: "eaten:meal-2",
        successMessage: "Meal 2 marked eaten.", failureMessage: "Meal 2 did not save.", stale: () => gone });
    });
    gone = true; await act(async () => { first.resolve(); await sr1; }); const out = await act(async () => sr2);
    expect([s2.mock.calls.length, out.ok, sr.current.notice, sr.current.phaseFor("eaten:meal-2"), vib().mock.calls.length])
      .toEqual([0, false, null, "idle", 1]);
  });

  it.each([
    ["is saved", true, {}], ["is saved with an Undo", true, { undo: { action: () => {} } }], ["fails", false, {}],
  ] as const)("starts no timer when a write %s after its screen has closed", async (_how, saved, more) => {
    const op = deferred<string>(), { result, unmount } = renderHook(() => useActionFeedback());
    let settled!: ReturnType<typeof result.current.run<string>>;
    act(() => { settled = result.current.run(() => op.promise, { kind: "commit", successMessage: "Saved.", ...more }); });
    await act(async () => { await flush(); }); unmount();
    await act(async () => { if (saved) op.resolve("saved"); else op.reject(new Error("offline")); await settled; });
    expect((await settled).ok).toBe(saved); expect(vi.getTimerCount()).toBe(0);
  });

  it("starts no timer for an Undo that joins an earlier error after its screen has closed", async () => {
    const op = deferred(), { result, unmount } = renderHook(() => useActionFeedback()); let first!: Promise<unknown>, second!: Promise<unknown>;
    act(() => {
      first = result.current.run(...fail("First did not save.", true));
      second = result.current.run(() => op.promise, { kind: "commit", queue: true, successMessage: "Second saved.", undo: { action: () => {} } });
    });
    await act(async () => { await first; await flush(); }); expect(result.current.notice?.message).toBe("First did not save."); unmount();
    await act(async () => { op.resolve(); await second; }); expect(vi.getTimerCount()).toBe(0);
  });

  it("still ends the confirmation and the notice under Strict Mode, which runs every effect twice", async () => {
    const { result: r } = renderHook(() => useActionFeedback(), { wrapper: StrictMode });
    await act(async () => { await r.current.run(async () => "ok", { kind: "commit", successMessage: "Saved.", confirm: "notice" }); });
    expect([r.current.phase, r.current.notice?.message]).toEqual(["success", "Saved."]);
    act(() => vi.advanceTimersByTime(1_600)); expect([r.current.phase, r.current.notice]).toEqual(["idle", null]);
    await act(async () => { await r.current.run(...fail("That did not save.")); }); expect(r.current.phase).toBe("failed");
    act(() => vi.advanceTimersByTime(5_000)); expect(r.current.phase).toBe("idle");
  });

  it("notify handles success/Undo timeouts and persistent error dismiss; toast announces alert and Undo", () => {
    const r = runHook(); act(() => r.current.notify({ tone: "success", message: "Logged." }));
    expect([r.current.notice?.message, r.current.phase, vib().mock.calls.length]).toEqual(["Logged.", "idle", 0]);
    act(() => vi.advanceTimersByTime(2_000)); expect(r.current.notice).toBeNull();
    act(() => r.current.notify({ tone: "error", message: "Mark this meal not eaten first." }));
    act(() => vi.advanceTimersByTime(60_000)); expect(r.current.notice?.message).toBe("Mark this meal not eaten first.");
    act(() => r.current.dismiss()); expect(r.current.notice).toBeNull();
    act(() => r.current.notify({ tone: "success", message: "Note saved.", action: { label: "Undo", action: vi.fn() } }));
    act(() => vi.advanceTimersByTime(4_999)); expect(r.current.notice?.action?.label).toBe("Undo");
    act(() => vi.advanceTimersByTime(1)); expect(r.current.notice).toBeNull();
    const dismiss = vi.fn(), action = vi.fn();
    const { rerender } = render(<ActionFeedbackToast notice={{ tone: "error", message: "Could not save." }} onDismiss={dismiss} />);
    expect(role("alert").textContent).toContain("Could not save."); clickBtn("Dismiss notification");
    rerender(<ActionFeedbackToast notice={{ tone: "changed", message: "Meal changed.",
      action: { label: "Undo", action } }} onDismiss={dismiss} />);
    clickBtn("Undo"); expect([action.mock.calls.length, dismiss.mock.calls.length]).toEqual([1, 2]);
  });
});
