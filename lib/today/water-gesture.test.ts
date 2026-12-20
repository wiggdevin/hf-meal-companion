import { describe, expect, it, vi } from "vitest";
import { createWaterPress, cupsFromDrag, guardSelection, HOLD_MS, MAX_CUPS, PX_PER_CUP } from "./water-gesture";

function rig() {
  const ports = { onTap: vi.fn(), onHoldStart: vi.fn(), onAdjust: vi.fn(), onCommit: vi.fn(), onCancel: vi.fn() };
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const clock = {
    setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (handle: unknown) => { timers[(handle as number) - 1] = { fn: () => {}, ms: 0 }; },
  };
  return { ports, press: createWaterPress(ports, clock), fireHold: () => timers.splice(0).forEach((t) => t.fn()), timers };
}
const n = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.length;

describe("water press", () => {
  it.each<[string, () => void]>([
    ["tap released before hold adds one cup", () => {
      const { ports: p, press, timers } = rig(); press.down(100, 3); const ms = timers[0]?.ms; press.up();
      expect([ms, n(p.onTap), n(p.onHoldStart), n(p.onCommit), press.phase]).toEqual([HOLD_MS, 1, 0, 0, "idle"]);
    }],
    ["move before hold is not an adjust", () => {
      const { ports: p, press } = rig(); press.down(100, 3); press.move(160); expect(p.onAdjust).not.toHaveBeenCalled();
    }],
    ["hold opens slider at current count", () => {
      const { ports: p, press, fireHold } = rig(); press.down(100, 3); fireHold();
      expect([p.onHoldStart.mock.calls, press.phase]).toEqual([[[3]], "adjusting"]);
    }],
    ["adjusts one cup per PX_PER_CUP, changes only", () => {
      const { ports: p, press, fireHold } = rig(); press.down(100, 3); fireHold();
      press.move(100 + PX_PER_CUP); press.move(100 + PX_PER_CUP + 3); press.move(100 - 2 * PX_PER_CUP);
      expect(p.onAdjust.mock.calls.map((c) => c[0])).toEqual([4, 1]);
    }],
    ["commits shown count or null if back at start", () => {
      const [a, b] = [rig(), rig()];
      a.press.down(100, 3); a.fireHold(); a.press.move(100 + 2 * PX_PER_CUP); a.press.up();
      b.press.down(100, 3); b.fireHold(); b.press.move(100 + PX_PER_CUP); b.press.move(100); b.press.up();
      expect([a.ports.onCommit.mock.calls, n(a.ports.onTap), b.ports.onCommit.mock.calls]).toEqual([[[5]], 0, [[null]]]);
    }],
    ["clamps between 0 and MAX_CUPS", () =>
      expect([cupsFromDrag(1, -10 * PX_PER_CUP), cupsFromDrag(MAX_CUPS - 1, 10 * PX_PER_CUP)]).toEqual([0, MAX_CUPS])],
    ["cancel during press stops hold timer", () => {
      const { ports: p, press, fireHold } = rig(); press.down(100, 3); press.cancel(); fireHold();
      expect([n(p.onCancel), n(p.onTap), n(p.onHoldStart)]).toEqual([1, 0, 0]);
    }],
    ["cancel while adjusting closes without commit", () => {
      const { ports: p, press, fireHold } = rig(); press.down(100, 3); fireHold(); press.move(100 + PX_PER_CUP); press.cancel();
      expect([n(p.onCommit), n(p.onCancel), press.phase]).toEqual([0, 1, "idle"]);
    }],
    ["guardSelection blocks selection and touchmove until released", () => {
      type Ev = { cancelable: boolean; preventDefault: () => void };
      const ls = new Map<string, Array<(e: Ev) => void>>();
      const doc = {
        body: { style: { userSelect: "auto" } }, ranges: 1,
        getSelection: () => ({ removeAllRanges: () => { doc.ranges = 0; } }),
        addEventListener: (t: string, fn: (e: Ev) => void) => ls.set(t, [...(ls.get(t) ?? []), fn]),
        removeEventListener: (t: string, fn: (e: Ev) => void) => ls.set(t, (ls.get(t) ?? []).filter((f) => f !== fn)),
        fire: (t: string) => {
          const e = { cancelable: true, prevented: false, preventDefault() { e.prevented = true; } };
          for (const fn of ls.get(t) ?? []) fn(e); return e.prevented;
        },
      };
      const release = guardSelection(doc as unknown as Document);
      expect([doc.body.style.userSelect, doc.ranges, doc.fire("selectstart"), doc.fire("touchmove")]).toEqual(["none", 0, true, true]);
      release();
      expect([doc.body.style.userSelect, doc.fire("selectstart"), doc.fire("touchmove")]).toEqual(["auto", false, false]);
    }],
    ["snaps to goal within a cup (OD10)", () =>
      expect([cupsFromDrag(0, 7 * PX_PER_CUP, 8), cupsFromDrag(0, 9 * PX_PER_CUP, 8), cupsFromDrag(0, 5 * PX_PER_CUP, 8)])
        .toEqual([8, 8, 5])],
  ])("%s", (_n, fn) => fn());
});
