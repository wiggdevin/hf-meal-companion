// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import CupSlot, { cupName } from "@/components/today/CupSlot";
import type { OrbitWater } from "@/lib/today/health-orbit";
import { MAX_CUPS } from "@/lib/today/water-gesture";
import { SCRUB_HOLD_MS } from "@/lib/today/water-scrub";
import { btn, btns } from "./_fixtures";

const OZ: OrbitWater = { cups: 4, goal: 16, unit: "oz" };
const mount = (water: OrbitWater = OZ) => {
  const onAddCup = vi.fn(), onSetCups = vi.fn();
  const tile = (w: OrbitWater) => <MotionConfig reducedMotion="always"><CupSlot water={w} onAddCup={onAddCup} onSetCups={onSetCups} /></MotionConfig>;
  const utils = render(tile(water));
  return { ...utils, onAddCup, onSetCups, btn: () => btn(/water/i), rerenderWith: (w: OrbitWater) => utils.rerender(tile(w)) };
};
const barText = () => screen.queryAllByRole("status").map((el) => el.textContent ?? "").find((t) => t.includes("→")) ?? null;
const hold = (el: HTMLElement, x = 100, y = 40) => {
  fireEvent.pointerDown(el, { pointerId: 1, clientX: x, clientY: y, button: 0 });
  act(() => { vi.advanceTimersByTime(SCRUB_HOLD_MS + 10); });
};
const slideUp = (el: HTMLElement, x: number, y = 40) => {
  fireEvent.pointerMove(el, { pointerId: 1, clientX: x, clientY: y });
  fireEvent.pointerUp(el, { pointerId: 1 }); fireEvent.click(el);
};
const key = (el: HTMLElement, k: string, n = 1) => { for (let i = 0; i < n; i++) fireEvent.keyDown(el, { key: k }); };

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); window.scrollTo = () => {}; });
afterEach(() => { cleanup(); vi.useRealTimers(); delete (window as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent; });

describe("the cup (CupSlot)", () => {
  it("taps once, reads in ounces/cups/ml, keeps 44x96 pill geometry, and handles loading/no-goal copy", () => {
    const { btn: b, onAddCup, onSetCups, rerenderWith } = mount();
    fireEvent.pointerDown(b(), { pointerId: 1, clientX: 100, clientY: 40, button: 0 });
    fireEvent.pointerUp(b(), { pointerId: 1 }); fireEvent.click(b());
    expect([onAddCup.mock.calls.length, onSetCups.mock.calls.length]).toEqual([1, 0]);
    for (const [unit, label, text] of [
      ["oz", "Add 8 oz of water. 32 of 128 oz.", "32/128"],
      ["cups", "Add a cup of water. 4 of 16 cups.", "4/16"],
      ["ml", "Add 237 ml of water. 948 of 3,792 ml.", ""],
    ] as const) {
      rerenderWith({ ...OZ, unit }); expect(b().getAttribute("aria-label")).toBe(label);
      if (text) expect(b().textContent).toContain(text);
    }
    const css = readFileSync(join(process.cwd(), "components/today/CupSlot.module.css"), "utf8");
    const pill = /\.pill \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(b().className).toMatch(/pill/); expect(pill).toMatch(/height: 44px/); expect(pill).toMatch(/min-width: 96px/);
    expect([btns(/water/i).length, cupName(undefined), cupName({ cups: 3, goal: 0, unit: "cups" })])
      .toEqual([1, "Add a cup of water.", "Add a cup of water. 3 cups."]);
    render(<CupSlot onAddCup={() => {}} />);
    const loading = btns("Add a cup of water.").at(-1)!;
    expect(loading.disabled).toBe(true); expect(loading.textContent).not.toMatch(/\d/);
  });

  it("opens scrub bar on long press, cancels on zero/Escape/scroll, and never requests motion sensor", async () => {
    const requestPermission = vi.fn(async () => "granted");
    (window as { DeviceOrientationEvent?: unknown }).DeviceOrientationEvent = { requestPermission };
    const { btn: b, onAddCup, onSetCups } = mount();
    hold(b()); expect(barText()).toBe("+0 oz → 32 / 128 oz");
    fireEvent.pointerMove(b(), { pointerId: 1, clientX: 124, clientY: 40 }); expect(barText()).toBe("+8 oz → 40 / 128 oz");
    slideUp(b(), 200, 44); expect(onSetCups).toHaveBeenCalledExactlyOnceWith(12); expect(onAddCup).not.toHaveBeenCalled();
    await waitFor(() => expect(barText()).toBeNull()); onSetCups.mockClear();
    hold(b()); fireEvent.pointerMove(b(), { pointerId: 1, clientX: 180, clientY: 40 }); slideUp(b(), 100);
    hold(b()); fireEvent.pointerMove(b(), { pointerId: 1, clientX: 180, clientY: 40 });
    fireEvent.keyDown(window, { key: "Escape" }); await waitFor(() => expect(barText()).toBeNull());
    fireEvent.pointerUp(b(), { pointerId: 1 }); fireEvent.click(b());
    fireEvent.pointerDown(b(), { pointerId: 1, clientX: 100, clientY: 40, button: 0 });
    fireEvent.pointerMove(b(), { pointerId: 1, clientX: 100, clientY: 80 });
    act(() => { vi.advanceTimersByTime(SCRUB_HOLD_MS + 10); });
    fireEvent.pointerUp(b(), { pointerId: 1 }); fireEvent.click(b());
    expect([barText(), onSetCups.mock.calls.length, onAddCup.mock.calls.length, requestPermission.mock.calls.length]).toEqual([null, 0, 0, 0]);
  });

  it("takes keyboard amount, caps at MAX_CUPS, drops on Escape, handles mid-slide sync and arrows", () => {
    const first = mount(); first.btn().focus(); key(first.btn(), "ArrowRight", 2);
    expect(screen.getAllByRole("status").some((el) => el.textContent === "+16 oz → 48 / 128 oz")).toBe(true);
    fireEvent.click(first.btn()); expect(first.onSetCups).toHaveBeenCalledExactlyOnceWith(6); expect(first.onAddCup).not.toHaveBeenCalled();
    key(first.btn(), "ArrowRight"); key(first.btn(), "Escape");
    expect([barText(), first.onSetCups.mock.calls.length]).toEqual([null, 1]);
    cleanup();
    const capped = mount({ cups: MAX_CUPS - 1, goal: 16, unit: "cups" }); capped.btn().focus(); key(capped.btn(), "ArrowRight", 4);
    fireEvent.click(capped.btn()); expect(capped.onSetCups).toHaveBeenCalledExactlyOnceWith(MAX_CUPS);
    cleanup();
    const sync = mount({ cups: MAX_CUPS - 2, goal: 16, unit: "cups" }); hold(sync.btn());
    fireEvent.pointerMove(sync.btn(), { pointerId: 1, clientX: 400, clientY: 40 });
    sync.rerenderWith({ cups: MAX_CUPS - 1, goal: 16, unit: "cups" });
    fireEvent.pointerUp(sync.btn(), { pointerId: 1 }); fireEvent.click(sync.btn());
    expect(sync.onSetCups).toHaveBeenCalledExactlyOnceWith(MAX_CUPS);
    cleanup();
    const mixed = mount(); mixed.btn().focus(); key(mixed.btn(), "ArrowRight");
    hold(mixed.btn()); key(mixed.btn(), "ArrowRight", 2); slideUp(mixed.btn(), 124);
    expect(mixed.onSetCups).toHaveBeenCalledExactlyOnceWith(5); fireEvent.click(mixed.btn());
    expect([mixed.onSetCups.mock.calls.length, mixed.onAddCup.mock.calls.length]).toEqual([1, 1]);
  });
});
