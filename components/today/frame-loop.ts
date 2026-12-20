/** requestAnimationFrame loop that sleeps once `step` returns false or the tab hides. */
export type FrameLoop = { wake(): void; stop(): void };

export function runFrames(step: (now: number) => boolean): FrameLoop {
  let frame = 0, running = false, settled = false, stopped = false, woke = false;
  const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
  const tick = (now: number) => {
    if (stopped) { running = false; return; }
    woke = false;
    if (!step(now) && !woke) { running = false; settled = true; return; }
    frame = requestAnimationFrame(tick);
  };
  const start = () => { if (running || stopped || hidden()) return; running = true; frame = requestAnimationFrame(tick); };
  const onVis = () => {
    if (hidden()) { if (running) { cancelAnimationFrame(frame); running = false; } }
    else if (!settled) start();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  start();
  return {
    wake() { settled = false; woke = true; start(); },
    stop() {
      stopped = true; cancelAnimationFrame(frame); running = false;
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    },
  };
}
