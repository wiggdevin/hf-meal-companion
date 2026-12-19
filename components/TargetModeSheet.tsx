"use client";

import { useId, useState } from "react";
import Sheet from "@/components/Sheet";
import Stepper from "@/components/Stepper";
import Button from "@/components/ui/Button";
import Segmented, { tabId } from "@/components/ui/Segmented";
import { authoredDays, validatePercentProfile, type GramTargets, type MacroFloors, type MacroPercents } from "@/lib/targets/percent";
import type { TargetsRequest } from "@/lib/api-types";
import type { Macros } from "@/lib/types";
import { targetDayFor } from "@/lib/targets/revision";
import { macroKcal } from "@/lib/scaling";

type TooLow = "training_kcal_too_low" | "rest_kcal_too_low";
type GramsStart = { kcalTrain: number; kcalRest: number; grams: GramTargets };
export type Preview =
  | { ok: true; training: GramTargets; rest: GramTargets; error?: undefined; minProteinPct?: undefined; minFatPct?: undefined }
  | { ok: false; error: string; minProteinPct: number; minFatPct: number; training: GramTargets; rest: GramTargets }
  | { ok: false; error: TooLow; minProteinPct?: undefined; minFatPct?: undefined; training: GramTargets; rest: GramTargets };

const gramsOf = (d: Macros): GramTargets => ({ proteinG: d.protein, fatG: d.fat, carbG: d.carbs });
const line = (label: string, g: GramTargets) => `${label}: ${g.proteinG} g protein · ${g.fatG} g fat · ${g.carbG} g carbs`;

export function previewGrams(kcalTrain: number, kcalRest: number, pct: MacroPercents, floors: MacroFloors): Preview {
  const days = authoredDays({ mode: "percent", kcalTrain, kcalRest, percent: pct });
  const training = gramsOf(days.training);
  const rest = gramsOf(days.rest);
  const check = validatePercentProfile(pct, kcalTrain, kcalRest, floors);
  if (!check.ok) return { ok: false, error: check.error, minProteinPct: check.minProteinPct, minFatPct: check.minFatPct, training, rest };
  if (days.tooLow) return { ok: false, error: days.tooLow === "rest" ? "rest_kcal_too_low" : "training_kcal_too_low", training, rest };
  return { ok: true, training, rest };
}

export function gramsModeKcal(initial: GramsStart, grams: GramTargets): { kcalTrain: number; kcalRest: number } {
  const restCarbG = Math.max(0, Math.round((initial.kcalRest - macroKcal({ protein: initial.grams.proteinG, carbs: 0, fat: initial.grams.fatG })) / 4));
  return {
    kcalTrain: macroKcal({ protein: grams.proteinG, carbs: grams.carbG, fat: grams.fatG }),
    kcalRest: macroKcal({ protein: grams.proteinG, carbs: restCarbG, fat: grams.fatG }),
  };
}

export function targetModeRequest(
  mode: "grams" | "percent", initial: GramsStart, percent: MacroPercents, grams: GramTargets, now: Date = new Date(),
): TargetsRequest {
  const effectiveFrom = targetDayFor(now);
  return mode === "percent"
    ? { mode, effectiveFrom, kcalTrain: initial.kcalTrain, kcalRest: initial.kcalRest, percent }
    : { mode, effectiveFrom, ...gramsModeKcal(initial, grams), grams };
}

const FIELDS = [
  ["Protein", "proteinPct", "proteinG"],
  ["Fat", "fatPct", "fatG"],
  ["Carbs", "carbPct", "carbG"],
] as const;

export default function TargetModeSheet({ initial, floors, saveError, saving = false, onClose, onSave }: {
  initial: { mode: "grams" | "percent"; kcalTrain: number; kcalRest: number; grams: GramTargets; percent: MacroPercents };
  floors: MacroFloors; saveError?: string | null; saving?: boolean; onClose: () => void; onSave: (req: TargetsRequest) => void;
}) {
  const [mode, setMode] = useState(initial.mode);
  const [pct, setPct] = useState<MacroPercents>(initial.percent);
  const [grams, setGrams] = useState<GramTargets>(initial.grams);
  const preview = previewGrams(initial.kcalTrain, initial.kcalRest, pct, floors);
  const gramsKcal = gramsModeKcal(initial, grams);
  const panelId = useId();
  const previewMsg = preview.ok ? null
    : preview.error === "training_kcal_too_low" || preview.error === "rest_kcal_too_low"
      ? `${preview.error === "rest_kcal_too_low" ? "Rest" : "Training"}-day calories are too low for this protein and fat. Lower protein or fat.`
      : preview.error === "percent_sum" ? "The three percentages must add up to 100."
        : preview.error === "protein_below_floor" ? `Protein needs at least ${preview.minProteinPct} %.`
          : `Fat needs at least ${preview.minFatPct} %.`;

  return (
    <Sheet title="Targets" subtitle="Grams, or percentages of the day" onClose={onClose}
      footer={
        <div className="flex flex-col gap-2">
          {saveError && <p role="alert" className="m-0 text-tiny font-normal text-alert">{saveError}</p>}
          <Button variant="primary" size="lg" block onClick={() => onSave(targetModeRequest(mode, initial, pct, grams))}
            status={saving ? "pending" : "idle"} disabled={saving || (mode === "percent" && !preview.ok)}>
            Save targets
          </Button>
        </div>
      }>
      <div className="flex flex-col gap-5">
        <div className="self-start">
          <Segmented label="Target units" value={mode} onChange={setMode} panel={panelId}
            options={[{ value: "grams", label: "Grams" }, { value: "percent", label: "Percent" }]} />
        </div>
        <div id={panelId} role="tabpanel" aria-labelledby={tabId(mode)} className="flex flex-col gap-5">
          {FIELDS.map(([label, pctKey, gKey]) => mode === "percent"
            ? <Stepper key={label} label={label} value={pct[pctKey]} step={1} unit="%" onChange={(v) => setPct({ ...pct, [pctKey]: v })} />
            : <Stepper key={label} label={label} value={grams[gKey]} step={5} unit="g" onChange={(v) => setGrams({ ...grams, [gKey]: v })} />)}
          <div className="well flex flex-col gap-1 px-4 py-3">
            <span className="text-tiny font-normal text-muted">
              {mode === "grams" ? `Training day: ${gramsKcal.kcalTrain} kcal` : line("Training day", preview.training)}
            </span>
            <span className="text-tiny font-normal text-muted">
              {mode === "grams" ? `Rest day: ${gramsKcal.kcalRest} kcal` : line("Rest day", preview.rest)}
            </span>
            {mode === "percent" && previewMsg && <span aria-live="polite" className="text-tiny font-normal text-charcoal">{previewMsg}</span>}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
