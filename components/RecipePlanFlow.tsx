"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import DateField from "@/components/ui/DateField";
import GlassSelect from "@/components/ui/GlassSelect";
import KcalText from "@/components/ui/KcalText";
import Thinking from "@/components/ui/Thinking";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { readMealSlots } from "@/components/recipes-hub/PutInMeal";
import { readableDay } from "@/components/RecipeEatenConfirm";
import { RECIPE_MACROS, type RecipeCandidate } from "@/lib/recipe-catalog/types";
import { acceptRecipePlan, previewRecipePlan } from "@/lib/recipe-plan-client";
import { rulesUncheckedMark } from "@/lib/recipes/rule-mark-wire";
import { ruleMarkReason } from "@/lib/rule-mark";
import type { RuleMark as RuleMarkValue } from "@/lib/types";
import { judgedRulesKey, localAvoidMark, phoneRulesKey, RECIPE_RECHECK_MARK, recipeRuleInputs, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { useSavedPlanMark, type SavedPlan } from "@/lib/recipes/saved-mark";
import type { RecipePreviewResult } from "@/lib/shopping/preview-contract";
import { displayAmount, distinctEvidenceIssues, evidenceSummary } from "@/lib/recipes/preview-display";
import { clock12, defaultSlot, localDate, type SlotChoice } from "@/lib/recipes-hub/put-in-meal";

const MACRO_LABEL = { kcal: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" } as const;
const ANY_MEAL: SlotChoice[] = Array.from({ length: 6 }, (_, i) => ({ slotId: `meal-${i + 1}`, label: `Meal ${i + 1}`, time: "", planned: null, eaten: false }));

function firstSlot(slots: readonly SlotChoice[], date: string, wanted?: string | null): string {
  if (wanted) return wanted;
  if (date === localDate()) {
    const now = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
    const ahead = slots.filter((s) => !s.eaten && s.time && s.time >= now);
    const next = ahead.find((s) => s.planned === null) ?? ahead[0];
    if (next) return next.slotId;
  }
  return defaultSlot(slots) ?? slots.find((s) => !s.eaten)?.slotId ?? slots[0]?.slotId ?? "meal-1";
}

function mealSlotsOn(date: string): SlotChoice[] {
  const read = date ? readMealSlots(date) : [];
  return read.length > 0 ? read : ANY_MEAL;
}

export default function RecipePlanFlow({ recipe, onClose, initialDate, initialSlotId, onPlanned }: {
  recipe: RecipeCandidate; onClose: () => void; initialDate?: string; initialSlotId?: string; onPlanned?: () => void;
}) {
  const [date, setDate] = useState(initialDate ?? localDate);
  const slots = useMemo(() => mealSlotsOn(date), [date]);
  const [slotId, setSlotId] = useState(() => firstSlot(mealSlotsOn(initialDate ?? localDate()), initialDate ?? localDate(), initialSlotId));
  const [fraction, setFraction] = useState<number | undefined>(undefined);
  const [preview, setPreview] = useState<RecipePreviewResult | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedPlan | null>(null);
  const [unchecked, setUnchecked] = useState<RuleMarkValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedMark = useSavedPlanMark(saved, recipe.ingredients);
  const { reader, stale: previewStale } = useRecipeReader<RecipePreviewResult>({
    apply: (result) => { setFraction(result.servingFraction); setPreview(result); setRequestId(null); },
    judged: (result) => judgedRulesKey(result) === phoneRulesKey(),
  });

  const mealOptions = (slots.some((s) => s.slotId === slotId) ? slots : [{ slotId, label: `Meal ${slotId.slice(5)}`, time: "", planned: null, eaten: false }, ...slots])
    .map((s) => ({ value: s.slotId, label: `${s.label}${s.time ? ` · ${clock12(s.time)}` : ""}${s.eaten ? " · Eaten" : ""}` }));
  const day = readableDay(date);
  const when = /^(Today|Yesterday|Tomorrow)$/.test(day) ? day.toLowerCase() : day;
  const slotLabel = slots.find((s) => s.slotId === slotId)?.label ?? `Meal ${slotId.slice(5)}`;
  const dropPreview = () => { reader.clear(); setPreview(null); setBusy(false); };

  async function prepare() {
    setBusy(true); setError(null); setUnchecked(null); setPreview(null); setRequestId(null);
    const outcome = await reader.read(async (signal) => {
      const result = await previewRecipePlan(recipe.recipeId, date, slotId, fraction, signal);
      if (result.recipe.revisionId !== recipe.revisionId) throw new Error("This recipe changed. Refresh the results before planning it.");
      return result;
    });
    if (outcome.status === "superseded") return;
    setBusy(false);
    if (outcome.status === "failed") {
      const mark = rulesUncheckedMark(outcome.error);
      if (mark) setUnchecked(mark); else setError(outcome.error instanceof Error ? outcome.error.message : "Preview failed.");
    }
  }

  async function accept() {
    if (!preview) return;
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id); setSaving(true); setError(null);
    const inputs = recipeRuleInputs();
    try {
      const selection = await acceptRecipePlan(recipe.recipeId, preview.previewId, id, !preview.exactFitAvailable);
      reader.clear();
      setSaved({ id: selection?.id, date, ruleMark: selection?.ruleMark ?? null, inputs });
      window.dispatchEvent(new Event("recipe-plan-accepted"));
      onPlanned?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not add the recipe."); }
    finally { setSaving(false); }
  }

  const invalidFraction = fraction !== undefined && (!Number.isFinite(fraction) || fraction < recipe.minServingFraction || fraction > recipe.maxServingFraction);

  return <section className="shell" aria-label={`Plan ${recipe.name}`}><div className="surface flex flex-col gap-3 p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 min-w-0 text-body font-semibold">Adjust portion · {recipe.name}</h3>
      <Button onClick={onClose}>Close</Button>
    </div>
    {saved ? <>
      <Notice tone="success" title="Added to the plan."><Link href="/shop" className="tap underline">Plan groceries in Shop</Link></Notice>
      <RuleMark mark={savedMark} />
    </> : <>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-body-sm">Date<DateField label="Date" className="mt-1 min-h-11 w-full px-2" value={date} disabled={saving}
          onChange={(next) => {
            const d = next ?? ""; setDate(d); dropPreview();
            const nextSlots = mealSlotsOn(d);
            if (!nextSlots.some((s) => s.slotId === slotId && !s.eaten)) setSlotId(firstSlot(nextSlots, d));
          }} /></label>
        <div className="min-w-0 text-body-sm"><span>Meal</span><GlassSelect aria-label="Meal" className="mt-1" value={slotId} disabled={saving}
          onChange={(next) => { setSlotId(next); dropPreview(); }} options={mealOptions} /></div>
      </div>
      <label className="text-body-sm">Servings (leave blank to size it to this meal)<input type="number" className="well mt-1 min-h-11 w-full px-2"
        min={recipe.minServingFraction} max={recipe.maxServingFraction} step="0.1" value={fraction ?? ""} disabled={saving}
        onChange={(e) => { setFraction(e.target.value ? Number(e.target.value) : undefined); dropPreview(); }} /></label>
      <Button variant="primary" disabled={busy || saving || !date || invalidFraction} onClick={() => void prepare()}>
        {busy ? <Thinking size="compact" label="Working…" /> : "Preview portion"}
      </Button>
      {unchecked && <Notice tone="attention" title={ruleMarkReason(unchecked)} />}
      {preview && <div className="flex flex-col gap-2" aria-label="Portion preview">
        <RuleMark mark={localAvoidMark(recipe.ingredients) ?? (previewStale || judgedRulesKey(preview) !== phoneRulesKey() ? RECIPE_RECHECK_MARK : preview.ruleMark)} />
        <p className="m-0 text-body-sm">{preview.exactFitAvailable ? "Exact portion" : "Approximate portion, from estimated nutrition"}. Suggested amount: {displayAmount(preview.servingFraction, 2)} serving{preview.servingFraction === 1 ? "" : "s"}. All ingredients keep the same ratio.</p>
        <p className="m-0 text-body-sm">Target for {slotLabel}, {when}: {preview.mealTarget
          ? <KcalText text={`${displayAmount(preview.mealTarget.kcal)} kcal · ${displayAmount(preview.mealTarget.protein)} g protein · ${displayAmount(preview.mealTarget.carbs)} g carbs · ${displayAmount(preview.mealTarget.fat)} g fat`} />
          : "not available"}.</p>
        <ul className="m-0 list-disc pl-5 text-body-sm">{preview.ingredientSnapshot.map((item) => (
          <li key={item.seq}>{recipe.ingredients.find((s) => s.seq === item.seq)?.name ?? "An ingredient"}: {displayAmount(item.quantity, 2)} {item.unit}</li>
        ))}</ul>
        <dl className="grid grid-cols-2 gap-2 text-body-sm">{RECIPE_MACROS.map((key) => {
          const snap = preview.nutritionSnapshot[key];
          const unit = key === "kcal" ? " kcal" : " g";
          return <div key={key}><dt>{MACRO_LABEL[key]}</dt><dd className="m-0">
            {snap?.status === "unknown" || snap?.value == null ? "Not known" : `${displayAmount(snap.value)}${unit}`}
            {snap?.status === "estimated" ? " · estimated" : ""}
            {snap?.status !== "unknown" && preview.gap[key] !== null ? ` · ${displayAmount(Math.abs(preview.gap[key]!))}${unit} ${preview.gap[key]! >= 0 ? "above" : "below"} target` : ""}
          </dd></div>;
        })}</dl>
        {preview.evidenceIssues.length > 0 && <div className="text-body-sm">
          <p className="m-0">{evidenceSummary(preview.evidenceIssues)} {preview.approximateFitAvailable
            ? "Nutrition is an estimate, not an exact fit." : "Some nutrition is missing, so this portion can’t be sized reliably."}</p>
          <Disclosure variant="row" size="sm" title="Evidence details" bodyClassName="pb-2">
            <ul className="m-0 list-disc pl-5">{distinctEvidenceIssues(preview.evidenceIssues).map((issue, i) => <li key={`${issue.code}:${issue.ingredientSeq ?? i}`}>{issue.message}</li>)}</ul>
          </Disclosure>
        </div>}
        <Button variant="primary" disabled={busy || saving || !preview.approximateFitAvailable} onClick={() => void accept()}>
          {saving ? "Saving…" : preview.exactFitAvailable ? "Add to plan" : "Accept approximate portion and add"}
        </Button>
      </div>}
    </>}
    {error && <Notice tone="error" title={error} />}
  </div></section>;
}
