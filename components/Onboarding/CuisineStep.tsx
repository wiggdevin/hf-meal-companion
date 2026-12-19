"use client";

import { useEffect, useState } from "react";
import CuisineChips, { cuisineCount } from "@/components/CuisineChips";
import TasteChipsField from "@/components/profile/TasteChipsField";
import { cuisinesFrom, type CuisineKey } from "@/lib/profile/cuisines";
import { readProfilePilot } from "@/lib/profile/profile-pilot-client";
import type { Settings } from "@/lib/types";

const CUISINE_AFTER_STEP = 3;
export const CUISINE_STEP_TITLE = "Cuisines";

export function useCuisineStep(step: number) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void readProfilePilot().then((on) => { if (live) setEnabled(on); }, () => {});
    return () => { live = false; };
  }, []);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<CuisineKey[] | null>(null);
  const [seenStep, setSeenStep] = useState(step);
  if (seenStep !== step) { setSeenStep(step); if (step !== CUISINE_AFTER_STEP) setOpen(false); }
  const at = enabled && open && step === CUISINE_AFTER_STEP;
  return {
    at, chosen, setChosen,
    total: (steps: number) => steps + (enabled ? 1 : 0),
    position: step + 1 + (enabled && (at || step > CUISINE_AFTER_STEP) ? 1 : 0),
    forward(): boolean {
      if (at) { setOpen(false); return false; }
      if (!enabled || step !== CUISINE_AFTER_STEP) return false;
      setOpen(true); return true;
    },
    back(): boolean {
      if (at) { setOpen(false); return true; }
      if (enabled && step === CUISINE_AFTER_STEP + 1) setOpen(true);
      return false;
    },
    withCuisines: (base: Settings): Settings => (chosen === null ? base : { ...base, cuisines: [...chosen] }),
  };
}

export default function CuisineStep({ base, chosen, onChange }: {
  base: Settings; chosen: CuisineKey[] | null; onChange: (next: CuisineKey[]) => void;
}) {
  const value = chosen ?? cuisinesFrom(base.cuisines);
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-caption font-normal text-charcoal">
        Which cuisines do you like? Pick up to 6, or skip this. Food ideas will lean toward them; they never rule a food out.
      </p>
      <CuisineChips label="Cuisines you like" value={value} onChange={onChange} />
      <p className="m-0 text-tiny font-light text-muted" aria-live="polite">{cuisineCount(value.length)}</p>
      <TasteChipsField source="onboarding" heading="Any taste you want to add?" />
    </div>
  );
}
