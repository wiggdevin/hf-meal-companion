"use client";

import { useRef } from "react";
import type { CookLine } from "@/lib/recipes/adapt";

export const MIN_SERVINGS = 1;
export const MAX_SERVINGS = 6;

/** Always call this with the one-serving lines: it never scales an already scaled list, so nothing drifts. */
export const scaleLines = (base: readonly CookLine[], servings: number): CookLine[] => base.map((line) =>
  ({ ...line, quantity: line.quantity * servings, grams: line.grams === null ? null : line.grams * servings }));

const BUTTON = "flex h-11 w-11 items-center justify-center rounded-full text-subheading text-graphite disabled:opacity-40";

export default function ServingsStepper({ value, max = MAX_SERVINGS, onChange }: { value: number; max?: number; onChange: (next: number) => void }) {
  const less = useRef<HTMLButtonElement>(null), more = useRef<HTMLButtonElement>(null);
  // The button that reaches a limit turns off under the finger or the keyboard: focus goes to the other one.
  function change(next: number, pressed: HTMLButtonElement) {
    onChange(next);
    if (document.activeElement !== pressed) return;
    if (next === MIN_SERVINGS) more.current?.focus();
    if (next === max) less.current?.focus();
  }
  return <div role="group" aria-label="Servings" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <span className="text-body font-medium">Servings</span>
    <div className="pill ml-auto inline-flex shrink-0"><div className="pill-in flex items-center">
      <button ref={less} type="button" aria-label="Fewer servings" disabled={value <= MIN_SERVINGS} className={BUTTON}
        onClick={(e) => change(Math.max(MIN_SERVINGS, value - 1), e.currentTarget)}>−</button>
      <span aria-live="polite" aria-atomic="true" className="min-w-11 text-center text-caption tabular-nums">{value}</span>
      <button ref={more} type="button" aria-label="More servings" disabled={value >= max} className={BUTTON}
        onClick={(e) => change(Math.min(max, value + 1), e.currentTarget)}>+</button>
    </div></div>
  </div>;
}
