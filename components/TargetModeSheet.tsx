"use client";

/**
 * Grams / percent toggle plus three steppers, opened from Settings (spec "Client changes").
 * In percent mode it shows the percentages the user entered AND the grams a save stores for a training
 * day and a rest day, live, from the same pure routine the server writer uses (`authoredDays`).
 */
import { useId, useState } from "react";
import Sheet from "@/components/Sheet";
import Stepper from "@/components/Stepper";
import Button from "@/components/ui/Button";
import Segmented, { tabId } from "@/components/ui/Segmented";
import {
  authoredDays, validatePercentProfile,
  type GramTargets, type MacroFloors, type MacroPercents,
} from "@/lib/targets/percent";
import type { TargetsRequest } from "@/lib/api-types";
import type { Macros } from "@/lib/types";
import { targetDayFor } from "@/lib/targets/revision";
import { macroKcal } from "@/lib/scaling";

type TooLow = "training_kcal_too_low" | "rest_kcal_too_low";

export type Preview =
  | { ok: true; training: GramTargets; rest: GramTargets;
      error?: undefined; minProteinPct?: undefined; minFatPct?: undefined }
  | { ok: false; error: string; minProteinPct: number; minFatPct: number;
      training: GramTargets; rest: GramTargets }
  /** A day the writer refuses: its calories leave no carbohydrate under this protein and fat. */
  | { ok: false; error: TooLow; minProteinPct?: undefined; minFatPct?: undefined;
      training: GramTargets; rest: GramTargets };

const gramsOf = (d: Macros): GramTargets => ({ proteinG: d.protein, fatG: d.fat, carbG: d.carbs });

/** The grams a percent save stores for each day, from the writer's own routine (audit DATA-2):
 *  the rest day keeps the training day's protein and fat and takes the carbohydrate left. */
export function previewGrams(
  kcalTrain: number, kcalRest: number, pct: MacroPercents, floors: MacroFloors,
): Preview {
  const days = authoredDays({ mode: "percent", kcalTrain, kcalRest, percent: pct });
  const training = gramsOf(days.training);
  const rest = gramsOf(days.rest);
  const check = validatePercentProfile(pct, kcalTrain, kcalRest, floors);
  if (!check.ok) {
    return { ok: false, error: check.error, minProteinPct: check.minProteinPct,
      minFatPct: check.minFatPct, training, rest };
  }
  if (days.tooLow) {
    const error: TooLow = days.tooLow === "rest" ? "rest_kcal_too_low" : "training_kcal_too_low";
    return { ok: false, error, training, rest };
  }
  return { ok: true, training, rest };
}

type GramsStart = { kcalTrain: number; kcalRest: number; grams: GramTargets };

/**
 * Grams mode: the calories each day follows the grams (docs/specs/phase-12-coach-tools.md 1.5). The
 * checked writer refuses calories that do not match the macros, so each step of a stepper moves the
 * calories with it: the training day is the Atwater kcal of the grams shown, and the rest day keeps
 * its own carbs (from the calories the sheet opened with) under the same protein and fat. +5 g
 * protein is +20 kcal on both days.
 */
export function gramsModeKcal(
  initial: GramsStart, grams: GramTargets,
): { kcalTrain: number; kcalRest: number } {
  const restCarbG = Math.max(0, Math.round(
    (initial.kcalRest - macroKcal({ protein: initial.grams.proteinG, carbs: 0, fat: initial.grams.fatG })) / 4));
  return {
    kcalTrain: macroKcal({ protein: grams.proteinG, carbs: grams.carbG, fat: grams.fatG }),
    kcalRest: macroKcal({ protein: grams.proteinG, carbs: restCarbG, fat: grams.fatG }),
  };
}

/** The request a save sends, dated by the phone's own day at the tap like every other target
 *  writer: the UTC date is tomorrow every US evening, which would leave today on the old numbers
 *  (audit A054). */
export function targetModeRequest(
  mode: "grams" | "percent", initial: GramsStart,
  percent: MacroPercents, grams: GramTargets, now: Date = new Date(),
): TargetsRequest {
  const effectiveFrom = targetDayFor(now);
  if (mode === "percent") {
    return { mode, effectiveFrom, kcalTrain: initial.kcalTrain, kcalRest: initial.kcalRest, percent };
  }
  return { mode, effectiveFrom, ...gramsModeKcal(initial, grams), grams };
}

const line = (label: string, g: GramTargets) =>
  `${label}: ${g.proteinG} g protein · ${g.fatG} g fat · ${g.carbG} g carbs`;

export default function TargetModeSheet({ initial, floors, saveError, saving = false, onClose, onSave }: {
  initial: { mode: "grams" | "percent"; kcalTrain: number; kcalRest: number;
    grams: GramTargets; percent: MacroPercents };
  floors: MacroFloors;
  saveError?: string | null;
  /** A save is in flight: the button shows it and takes no second tap. */
  saving?: boolean;
  onClose: () => void;
  onSave: (req: TargetsRequest) => void;
}) {
  const [mode, setMode] = useState(initial.mode);
  const [pct, setPct] = useState<MacroPercents>(initial.percent);
  const [grams, setGrams] = useState<GramTargets>(initial.grams);

  const preview = previewGrams(initial.kcalTrain, initial.kcalRest, pct, floors);
  const gramsKcal = gramsModeKcal(initial, grams);
  const panelId = useId();

  function save() {
    onSave(targetModeRequest(mode, initial, pct, grams));
  }

  return (
    <Sheet title="Targets" subtitle="Grams, or percentages of the day" onClose={onClose}
      footer={
        <div className="flex flex-col gap-2">
          {saveError && (
            <p role="alert" className="m-0 text-tiny font-normal text-alert">
              {saveError}
            </p>
          )}
          <Button variant="primary" size="lg" block onClick={save}
            status={saving ? "pending" : "idle"}
            disabled={saving || (mode === "percent" && !preview.ok)}>
            Save targets
          </Button>
        </div>
      }>
      <div className="flex flex-col gap-5">
        {/* The system segmented control: the olive lens marks the unit (it used to be a weight change
            only, too faint to read as chosen). */}
        <div className="self-start">
          <Segmented label="Target units" value={mode} onChange={setMode} panel={panelId}
            options={[{ value: "grams", label: "Grams" }, { value: "percent", label: "Percent" }]} />
        </div>
        <div id={panelId} role="tabpanel" aria-labelledby={tabId(mode)} className="flex flex-col gap-5">
          {mode === "percent" ? (
            <>
              <Stepper label="Protein" value={pct.proteinPct} step={1} unit="%"
                onChange={(v) => setPct({ ...pct, proteinPct: v })} />
              <Stepper label="Fat" value={pct.fatPct} step={1} unit="%"
                onChange={(v) => setPct({ ...pct, fatPct: v })} />
              <Stepper label="Carbs" value={pct.carbPct} step={1} unit="%"
                onChange={(v) => setPct({ ...pct, carbPct: v })} />
            </>
          ) : (
            <>
              <Stepper label="Protein" value={grams.proteinG} step={5} unit="g"
                onChange={(v) => setGrams({ ...grams, proteinG: v })} />
              <Stepper label="Fat" value={grams.fatG} step={5} unit="g"
                onChange={(v) => setGrams({ ...grams, fatG: v })} />
              <Stepper label="Carbs" value={grams.carbG} step={5} unit="g"
                onChange={(v) => setGrams({ ...grams, carbG: v })} />
            </>
          )}

          {mode === "grams" && (
            <div className="well flex flex-col gap-1 px-4 py-3">
              <span className="text-tiny font-normal text-muted">
                {`Training day: ${gramsKcal.kcalTrain} kcal`}
              </span>
              <span className="text-tiny font-normal text-muted">
                {`Rest day: ${gramsKcal.kcalRest} kcal`}
              </span>
            </div>
          )}

          {mode === "percent" && (
            <div className="well flex flex-col gap-1 px-4 py-3">
              <span className="text-tiny font-normal text-muted">
                {line("Training day", preview.training)}
              </span>
              <span className="text-tiny font-normal text-muted">
                {line("Rest day", preview.rest)}
              </span>
              {!preview.ok && (
                <span aria-live="polite" className="text-tiny font-normal text-charcoal">
                  {preview.error === "training_kcal_too_low" || preview.error === "rest_kcal_too_low"
                    ? `${preview.error === "rest_kcal_too_low" ? "Rest" : "Training"}-day calories are too low for this protein and fat. Lower protein or fat.`
                    : preview.error === "percent_sum"
                    ? "The three percentages must add up to 100."
                    : preview.error === "protein_below_floor"
                      ? `Protein needs at least ${preview.minProteinPct} %.`
                      : `Fat needs at least ${preview.minFatPct} %.`}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
