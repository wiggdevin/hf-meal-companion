"use client";

import { useEffect, useRef, useState } from "react";
import type { WeightUnit } from "@/components/coach/attachments/WeighInField";
import { loadStore } from "@/lib/store";
import { SETTINGS_CHANGED_EVENT } from "@/lib/settings-events";

/** The text box: one 24 px line inside 10 px padding, growing to four lines before it scrolls. */
export const INPUT_PAD = 10;
const INPUT_LINE = 24;
export const INPUT_MIN = INPUT_LINE + 2 * INPUT_PAD;
const INPUT_MAX = 4 * INPUT_LINE + 2 * INPUT_PAD;

/** The height the box's text needs, between one line and INPUT_MAX. */
export function textHeight(box: HTMLTextAreaElement): number {
  const kept = box.style.height;
  box.style.height = "0px";
  const needed = box.scrollHeight;
  box.style.height = kept;
  return Math.min(INPUT_MAX, Math.max(INPUT_MIN, needed));
}

export function preferredWeightUnit(): WeightUnit {
  const settings = loadStore().settings as unknown as { weightUnit?: unknown };
  return settings.weightUnit === "kg" ? "kg" : "lb";
}

/** Tracks the account's preferred weight unit and clears a draft if the unit flips underneath it. */
export function useDockWeightUnit() {
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(preferredWeightUnit);
  const [weightDraft, setWeightDraft] = useState("");
  const shownUnit = useRef(weightUnit);

  useEffect(() => {
    const reread = () => {
      const next = preferredWeightUnit();
      if (next !== shownUnit.current) setWeightDraft("");
      shownUnit.current = next;
      setWeightUnit(next);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, reread);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, reread);
  }, []);

  const refreshWeightUnit = () => {
    setWeightUnit(preferredWeightUnit());
  };

  return { weightUnit, weightDraft, setWeightDraft, refreshWeightUnit };
}
