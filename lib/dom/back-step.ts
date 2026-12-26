import { useEffect, useRef } from "react";

/** What the system's Back closes before Dash itself: the pages opened inside it, newest last. */
const steps: (() => void)[] = [];

export function useBackStep(open: boolean, onBack: () => void): void {
  const latest = useRef(onBack);
  useEffect(() => { latest.current = onBack; }, [onBack]);
  useEffect(() => {
    if (!open) return;
    const step = () => latest.current();
    steps.push(step);
    return () => { steps.splice(steps.indexOf(step), 1); };
  }, [open]);
}
/** Closes the newest page, and says whether there was one. */
export function takeBackStep(): boolean {
  const step = steps.at(-1);
  step?.();
  return step !== undefined;
}
