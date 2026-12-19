/** Hold-to-adjust water dial state machine and text-selection guard. Pure except browserClock. */
export const HOLD_MS = 450;
export const PX_PER_CUP = 28;
export const MAX_CUPS = 30;

export type WaterPressClock = { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (handle: unknown) => void };
export const browserClock: WaterPressClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function cupsFromDrag(startCups: number, dx: number, goal = 0): number {
  const next = Math.round(startCups + dx / PX_PER_CUP);
  return goal > 0 && Math.abs(next - goal) <= 1 && goal <= MAX_CUPS ? goal : Math.min(MAX_CUPS, Math.max(0, next));
}

export type WaterPressPorts = {
  onTap: () => void; onHoldStart: (cups: number) => void; onAdjust: (cups: number) => void;
  onCommit: (cups: number | null) => void; onCancel: () => void;
};

export function createWaterPress(ports: WaterPressPorts, clock: WaterPressClock = browserClock) {
  let phase: "idle" | "pressing" | "adjusting" = "idle";
  let timer: unknown = null;
  let startX = 0;
  let startCups = 0;
  let shown = 0;
  const clear = () => { if (timer !== null) clock.clearTimeout(timer); timer = null; };
  return {
    get phase() { return phase; },
    down(x: number, cups: number) {
      if (phase !== "idle") return;
      phase = "pressing"; startX = x; startCups = cups; shown = cups;
      timer = clock.setTimeout(() => { timer = null; phase = "adjusting"; ports.onHoldStart(startCups); }, HOLD_MS);
    },
    move(x: number, goal = 0) {
      if (phase !== "adjusting") return;
      const next = cupsFromDrag(startCups, x - startX, goal);
      if (next !== shown) { shown = next; ports.onAdjust(next); }
    },
    up() {
      if (phase === "pressing") { clear(); phase = "idle"; ports.onTap(); return; }
      if (phase === "adjusting") { phase = "idle"; ports.onCommit(shown === startCups ? null : shown); }
    },
    cancel() { if (phase === "idle") return; clear(); phase = "idle"; ports.onCancel(); },
  };
}

export type WaterPress = ReturnType<typeof createWaterPress>;

export function guardSelection(doc: Document): () => void {
  const previous = doc.body.style.userSelect;
  doc.body.style.userSelect = "none";
  doc.getSelection()?.removeAllRanges();
  const block = (e: Event) => { if (e.cancelable) e.preventDefault(); };
  doc.addEventListener("selectstart", block);
  doc.addEventListener("touchmove", block, { passive: false });
  return () => {
    doc.body.style.userSelect = previous;
    doc.removeEventListener("selectstart", block);
    doc.removeEventListener("touchmove", block);
  };
}
