/** Long-press horizontal scrub state machine for rapid water logging. */
import { browserClock, MAX_CUPS, type WaterPressClock } from "@/lib/today/water-gesture";
import { formatWater, formatWaterDelta, waterNumber, type WaterUnit } from "@/lib/water-units";

export const SCRUB_HOLD_MS = 350;
export const SCRUB_SLOP_PX = 10;
export type ScrubClock = WaterPressClock;

export function scrubSteps(dx: number): number {
  if (!Number.isFinite(dx)) return 0;
  const d = Math.abs(dx);
  const steps = Math.floor(d / 24 + 4 * (d / 100) ** 2);
  return dx < 0 ? -steps : steps;
}

export function clampPending(steps: number, cups: number, max: number = MAX_CUPS): number {
  const current = Math.max(0, Math.floor(Number.isFinite(cups) ? cups : 0));
  return Math.min(Math.max(0, max - current), Math.max(-current, Math.trunc(steps)));
}

export function createWaterScrub(ports: { onHold: () => void; onStep: (pending: number) => void; onCommit: (pending: number) => void; onCancel: () => void }, clock: ScrubClock = browserClock) {
  let phase: "idle" | "pressing" | "scrubbing" = "idle";
  let timer: unknown = null;
  let [startX, startY, holdX, cups, max, pending] = [0, 0, 0, 0, MAX_CUPS, 0];
  const clear = () => { if (timer !== null) clock.clearTimeout(timer); timer = null; };
  return {
    get phase() { return phase; },
    get pending() { return pending; },
    down(x: number, y: number, dayCups: number, cap = MAX_CUPS) {
      if (phase !== "idle") return;
      phase = "pressing"; [startX, startY, holdX, cups, max, pending] = [x, y, x, dayCups, cap, 0];
      timer = clock.setTimeout(() => { timer = null; phase = "scrubbing"; ports.onHold(); }, SCRUB_HOLD_MS);
    },
    move(x: number, y: number) {
      if (phase === "pressing") { if (Math.hypot(x - startX, y - startY) > SCRUB_SLOP_PX) { clear(); phase = "idle"; } else holdX = x; return; }
      if (phase !== "scrubbing") return;
      const next = clampPending(scrubSteps(x - holdX), cups, max);
      if (next !== pending) { pending = next; ports.onStep(next); }
    },
    up(): "tap" | "commit" | "cancel" | "none" {
      if (phase === "pressing") { clear(); phase = "idle"; return "tap"; }
      if (phase !== "scrubbing") return "none";
      const amount = pending;
      phase = "idle"; pending = 0;
      if (amount !== 0) { ports.onCommit(amount); return "commit"; }
      ports.onCancel(); return "cancel";
    },
    cancel() { const was = phase === "scrubbing"; clear(); phase = "idle"; pending = 0; if (was) ports.onCancel(); },
  };
}

export function scrubParts(cups: number, pending: number, goal: number, unit: WaterUnit) {
  const total = Math.max(0, cups + pending);
  return { delta: formatWaterDelta(pending, unit), after: goal > 0 ? `${waterNumber(total, unit)} / ${formatWater(goal, unit)}` : formatWater(total, unit) };
}
export const scrubText = (cups: number, pending: number, goal: number, unit: WaterUnit) => {
  const { delta, after } = scrubParts(cups, pending, goal, unit);
  return `${delta} \u2192 ${after}`;
};
