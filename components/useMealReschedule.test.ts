import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ cleanups: [] as (() => void)[], setters: [] as ReturnType<typeof vi.fn>[], el: null as unknown }));
vi.mock("react", () => ({
  useRef: (v: unknown) => ({ current: v === null ? h.el : v }),
  useState: (v: unknown) => { const s = vi.fn(); h.setters.push(s); return [v, s]; },
  useEffect: (effect: () => void | (() => void)) => { const fn = effect(); if (fn) h.cleanups.push(fn); },
}));
vi.mock("@/lib/haptics", () => ({ selectionHaptic: vi.fn() }));
import { useMealReschedule } from "./useMealReschedule";

class CardElement extends EventTarget { closest() { return null; } getBoundingClientRect() { return { width: 300 }; } }
const ev = (t: EventTarget, type: string, extra: Record<string, unknown>) => {
  const e = Object.assign(new Event(type, { cancelable: true }), extra); t.dispatchEvent(e); return e;
};
const ptr = (t: EventTarget, type: string, y = 400, x = 100) =>
  ev(t, type, { pointerType: "mouse", button: 0, clientX: x, clientY: y });
const tch = (t: EventTarget, type: string, y = 400) => ev(t, type, { touches: [{ clientX: 100, clientY: y }] });
const el = () => h.el as EventTarget;
const clear = () => { h.cleanups.splice(0).forEach((fn) => fn()); h.setters = []; };

beforeEach(() => {
  vi.useFakeTimers(); h.setters = []; h.el = new CardElement();
  vi.stubGlobal("Element", CardElement);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { body: { style: { userSelect: "text" } } }));
  vi.stubGlobal("window", Object.assign(new EventTarget(), { innerHeight: 800, getSelection: () => ({ removeAllRanges() {} }) }));
});
afterEach(() => { clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("meal rescheduling gestures", () => {
  it("leaves a finger pan uncancelled and owns touch movement only after the hold", async () => {
    const saveA = vi.fn();
    useMealReschedule("12:00", saveA);
    tch(el(), "touchstart"); expect(tch(document, "touchmove", 425).defaultPrevented).toBe(false);
    vi.advanceTimersByTime(600); tch(document, "touchend", 425);
    expect(saveA).not.toHaveBeenCalled();
    clear();
    const saveB = vi.fn(), g = useMealReschedule("12:00", saveB);
    tch(el(), "touchstart"); vi.advanceTimersByTime(450);
    expect([tch(document, "touchmove", 488).defaultPrevented, document.body.style.userSelect]).toEqual([true, "none"]);
    expect(h.setters[0]).toHaveBeenLastCalledWith("12:30");
    tch(document, "touchend", 488);
    expect([h.setters[1].mock.lastCall, document.body.style.userSelect]).toEqual([[null], "text"]);
    await Promise.resolve();
    expect(saveB).toHaveBeenCalledExactlyOnceWith("12:30");
    expect(g.consumeSuppressedClick()).toBe(true);
  });

  it("supports mouse hold/drag and edge auto-scroll across the full day", async () => {
    const saveA = vi.fn();
    useMealReschedule("12:00", saveA);
    ptr(el(), "pointerdown"); vi.advanceTimersByTime(450);
    ptr(document, "pointermove", 312); ptr(document, "pointerup", 312);
    await Promise.resolve(); expect(saveA).toHaveBeenCalledExactlyOnceWith("11:30");
    clear();
    const saveB = vi.fn();
    useMealReschedule("12:00", saveB);
    ptr(el(), "pointerdown"); vi.advanceTimersByTime(450);
    ptr(document, "pointermove", 790); vi.advanceTimersByTime(6000);
    expect(h.setters[0]).toHaveBeenLastCalledWith("23:45");
    ptr(document, "pointermove", 5); vi.advanceTimersByTime(12000);
    expect(h.setters[0]).toHaveBeenLastCalledWith("00:00");
    ptr(document, "pointerup", 5); await Promise.resolve();
    expect(saveB).toHaveBeenCalledExactlyOnceWith("00:00");
  });

  it("ignores interrupted, unmounted, and Escape-cancelled gestures, and opens swap on right swipe", async () => {
    const save = vi.fn(), swap = vi.fn();
    useMealReschedule("12:00", save);
    tch(el(), "touchstart"); vi.advanceTimersByTime(450); tch(document, "touchmove", 488);
    document.dispatchEvent(new Event("touchcancel")); tch(document, "touchend");
    clear();
    useMealReschedule("12:00", save);
    ptr(el(), "pointerdown"); clear();
    vi.advanceTimersByTime(600); ptr(document, "pointermove", 488); ptr(document, "pointerup", 488);
    useMealReschedule("12:00", save);
    ptr(el(), "pointerdown"); vi.advanceTimersByTime(450); ptr(document, "pointermove", 488);
    ev(document, "keydown", { key: "Escape" }); vi.advanceTimersByTime(20000); ptr(document, "pointerup", 488);
    await Promise.resolve();
    expect([save.mock.calls.length, document.body.style.userSelect]).toEqual([0, "text"]);
    clear();
    const g = useMealReschedule("12:00", save, swap);
    ptr(el(), "pointerdown"); expect(ptr(document, "pointermove", 402, 180).defaultPrevented).toBe(true);
    ptr(document, "pointerup", 402);
    expect([swap.mock.calls.length, save.mock.calls.length, g.consumeSuppressedClick()]).toEqual([1, 0, true]);
  });
});
