"use client";

import { useEffect, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import { formatMacro } from "@/components/nutrition/spec";
import { applyAvoidOffer, noteSuggestsAvoid, ROLE_LABELS, UNIT_LABELS, type Food } from "@/lib/foods";
import { kcalPer100Label, per100Base } from "@/lib/foods/display";
import { getFoodDetail } from "@/lib/catalog-client";
import { loadConstraints } from "@/lib/constraints-client";
import { currentAccountOrNull } from "@/lib/device/account";
import { currentRevisionAndIdentityFor, type ProductIdentity } from "@/lib/foods/food-revision-client";
import { markFoodLabelChecked } from "@/lib/foods/label-check-client";
import { canEditFoodNutrients, readPrefRefCache, verifyFoodNutrientsEditable, type FoodEditResult } from "@/lib/foods/prefs-client";
import { heldAllergenLine } from "@/lib/policy/held-allergens";
import { allergenKey, CROSS_CONTACT_NOTE } from "@/lib/policy/allergens";
import { ruleLabel } from "@/lib/reference";
import Button from "@/components/ui/Button";
import GlassSelect from "@/components/ui/GlassSelect";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";

const LABEL = "text-tiny font-normal text-graphite", CAPTION = "text-tiny font-normal leading-body-sm text-muted";
const OFFER = "tap rounded-xl bg-fog text-charcoal text-caption font-normal text-left";
const fieldValue = (perUnit: number, scale: number) => scale === 1 ? String(perUnit) : String(Math.round(perUnit * scale * 100) / 100);

export const foodSheetAction = (status: Food["status"]): { next: Food["status"]; label: string } =>
  status === "avoid" ? { next: "neutral", label: "Remove from Avoid" }
    : status === "neutral" ? { next: "eats", label: "Add to Favorites" } : { next: "avoid", label: "Add to Avoid" };

export default function FoodSheet({ food, onSetStatus, onSetNote, onSave, onClose }: {
  food: Food; onSetStatus: (status: Food["status"]) => void; onSetNote: (note: string) => void;
  onSave?: (changes: { note: string; role: Food["role"]; perUnit: Food["perUnit"] }) => Promise<FoodEditResult>; onClose: () => void;
}) {
  const fieldScale = food.unit === "g" || food.unit === "ml" ? 100 : 1;
  const fieldLabel = fieldScale === 100 ? `100 ${UNIT_LABELS[food.unit]}` : `1 ${UNIT_LABELS[food.unit]}`;
  const initMacros = {
    protein: fieldValue(food.perUnit.protein, fieldScale), carbs: fieldValue(food.perUnit.carbs, fieldScale),
    fat: fieldValue(food.perUnit.fat, fieldScale),
  };
  const [note, setNote] = useState(food.note ?? "");
  const [role, setRole] = useState(food.role);
  const [macros, setMacros] = useState<Record<keyof Food["perUnit"], string>>(initMacros);
  const [nutritionEditable, setNutritionEditable] = useState(false);
  const [savedDraft, setSavedDraft] = useState({ note: food.note ?? "", role: food.role, macros: initMacros });
  const feedback = useActionFeedback();
  const saving = feedback.phase === "pending", base = per100Base(food), avoid = food.status === "avoid";
  const action = foodSheetAction(food.status);
  // Keep original float verbatim when untouched so note-only saves skip nutrition edits.
  const val = (k: keyof Food["perUnit"]) => macros[k] === initMacros[k] ? food.perUnit[k] : Number(macros[k]) / fieldScale;
  const perUnit = { protein: val("protein"), carbs: val("carbs"), fat: val("fat") };
  const validMacros = Object.values(macros).every((r) => r.trim() !== "" && Number.isFinite(Number(r)) && Number(r) >= 0);
  const dirty = note !== savedDraft.note || role !== savedDraft.role
    || (Object.keys(macros) as (keyof typeof macros)[]).some((k) => macros[k] !== savedDraft.macros[k]);

  useEffect(() => {
    let live = true;
    if (canEditFoodNutrients(food)) {
      void verifyFoodNutrientsEditable(food).then((ok) => live && setNutritionEditable(ok)).catch(() => live && setNutritionEditable(false));
    }
    return () => { live = false; };
  }, [food]);

  const subtitle = `${ROLE_LABELS[food.role]} · ${kcalPer100Label(food)} · `
    + `${formatMacro(food.perUnit.protein * base.factor)}g protein · `
    + `${formatMacro(food.perUnit.carbs * base.factor)}g carbs · ${formatMacro(food.perUnit.fat * base.factor)}g fat`;
  return (
    <Sheet title={food.name} onClose={onClose} subtitle={subtitle} footer={
      <div className="flex flex-col gap-2">
        <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
        {onSave && (
          <Button variant="primary" size="lg" block aria-busy={feedback.controlProps["aria-busy"]}
            className={feedback.controlProps.className} disabled={saving || !validMacros || !dirty} onClick={() => {
              const draft = { note, role, macros };
              void feedback.run(() => onSave({ note, role, perUnit }), {
                kind: "commit", failureMessage: (c) => (c instanceof Error ? c.message : "Could not save changes. Try again."),
              }).then((out) => {
                if (!out.ok) return; setSavedDraft(draft);
                feedback.notify({ tone: "success", message: out.value.syncing ? "Saved — syncing." : "Changes saved." });
              });
            }}>{saving ? "Saving…" : "Save changes"}</Button>
        )}
        <Button variant={avoid ? "primary" : "secondary"} size="lg" block disabled={saving || dirty}
          onClick={() => { onSetNote(note); onSetStatus(action.next); }}>{action.label}</Button>
      </div>
    }>
      <div className="flex flex-col gap-2 px-0.5"><span className={LABEL}>Food group</span>
        <GlassSelect aria-label="Food group" value={role} disabled={food.status === "neutral"}
          onChange={(n) => setRole(n as Food["role"])} options={Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }))} />
        {food.status === "neutral" && <span className={CAPTION}>Add this food to Favorites to change its group.</span>}
      </div>
      {nutritionEditable && (
        <fieldset className="grid grid-cols-3 gap-2 border-0 p-0">
          <legend className={`mb-1 ${LABEL}`}>Nutrition per {fieldLabel}</legend>
          {(["protein", "carbs", "fat"] as const).map((k) => (
            <label key={k} className="min-w-0 text-xs">{k === "carbs" ? "Carbs g" : `${k[0].toUpperCase()}${k.slice(1)} g`}
              <input type="number" inputMode="decimal" min="0" step="any" className="well mt-1 min-h-11 w-full min-w-0 px-2"
                value={macros[k]} onChange={(e) => setMacros((cur) => ({ ...cur, [k]: e.target.value }))} />
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex flex-col gap-2 px-0.5"><span className={LABEL}>Note to self</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
          placeholder="e.g. fine plain, bad with oil · hurt on 9/12" className="well w-full resize-none px-4 py-3 text-body font-medium text-charcoal" />
      </label>
      {dirty && <p className={`m-0 ${CAPTION}`}>Save changes before moving this food.</p>}
      {!avoid && noteSuggestsAvoid(note) && (
        <button type="button" disabled={saving || dirty} className={`w-full px-4 ${OFFER}`}
          onClick={() => { const m = applyAvoidOffer({ ...food, note }); onSetNote(m.note ?? ""); onSetStatus(m.status); }}>
          Sounds like this one hurt. Move to Avoid?
        </button>
      )}
      <LabelCheck food={food} />
      <p className={`m-0 px-0.5 pt-3 ${CAPTION}`}>
        {avoid ? "This food is off the menu. No meal will include it until you bring it back."
          : food.status === "neutral" ? "This food is saved, but it is not in Favorites or Avoid. Tap Add to Favorites to have it suggested first."
            : "Moving it to Avoid takes it out of every meal at once. You can bring it back any time."}
      </p>
    </Sheet>
  );
}

export function LabelCheck({ food }: { food: Food }) {
  const [allergens, setAllergens] = useState<string[]>([]);
  const [heldAllergens, setHeldAllergens] = useState<string[]>([]);
  const [expectedRevisions, setExpectedRevisions] = useState<Record<string, number>>({});
  const [meta, setMeta] = useState<{ ready: boolean; failed: boolean; attempt: number; state: "idle" | "saving" | "done" | "unavailable"; identity: ProductIdentity | null }>({
    ready: false, failed: false, attempt: 0, state: "idle", identity: null,
  });
  const foodRefIdRef = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => { if (live) setMeta((m) => ({ ...m, failed: false })); });
    void loadConstraints().then((l) => { if (live && l) setAllergens(l.profile.avoid_allergens); });
    const userId = currentAccountOrNull()?.userId;
    const refs = userId ? readPrefRefCache(userId)[food.id] : undefined;
    const ref = refs?.catalogRefId ?? refs?.userRefId ?? null;
    foodRefIdRef.current = ref;
    if (userId && food.catalogFoodId !== undefined) {
      void getFoodDetail(food.catalogFoodId).then((r) => { if (live && r.kind === "ok") setHeldAllergens(r.detail.heldAllergens ?? []); }).catch(() => {});
    }
    void (ref ? currentRevisionAndIdentityFor(ref) : Promise.resolve(null)).then((found) => {
      if (!live) return;
      if (ref && found === null) { setMeta((m) => ({ ...m, failed: true })); return; }
      if (ref && found) setExpectedRevisions({ [ref]: found.revisionId });
      setMeta((m) => ({ ...m, identity: found?.identity ?? null, ready: true }));
    }, () => { if (live) setMeta((m) => ({ ...m, failed: true })); });
    return () => { live = false; };
  }, [food.id, food.catalogFoodId, meta.attempt]);

  if (!allergens.length || food.status === "avoid") return null;
  const held = new Set(heldAllergens.map(allergenKey));
  const heldKeys = allergens.filter((k) => held.has(allergenKey(k)));
  const checkableKeys = allergens.filter((k) => !held.has(allergenKey(k)));
  const names = checkableKeys.map((k) => ruleLabel(k).toLowerCase()).join(", ");
  const mark = async () => {
    setMeta((m) => ({ ...m, state: "saving" }));
    const covered = await markFoodLabelChecked(food.id, true, { allergenKeys: checkableKeys, expectedRevisions, foodRefId: foodRefIdRef.current });
    setMeta((m) => ({ ...m, state: covered && covered.length > 0 ? "done" : "unavailable" }));
  };
  return (
    <div className="flex flex-col gap-2">
      <span className={LABEL}>Label check</span>
      {meta.identity && <p className={`m-0 ${CAPTION}`}>{meta.identity.brand ? `${meta.identity.description} · ${meta.identity.brand}` : meta.identity.description}</p>}
      {heldKeys.length > 0 && <div className="flex flex-col gap-1">{heldKeys.map((k) => <p key={k} role="status" className={`m-0 ${CAPTION}`}>{heldAllergenLine(ruleLabel(k))}</p>)}</div>}
      {checkableKeys.length > 0 && (meta.state === "done"
        ? <p role="status" className={`m-0 ${CAPTION}`}>{`You checked this label for ${names}. ${CROSS_CONTACT_NOTE}`}</p>
        : <>
          <p className={`m-0 ${CAPTION}`}>Read this product&apos;s ingredient list for {names}? Mark it checked to record that you read it. A food already confirmed to contain one of them stays blocked either way.</p>
          <button type="button" onClick={mark} disabled={meta.state === "saving" || !meta.ready} className={`h-11 self-start px-3 ${OFFER}`}>
            {meta.state === "saving" ? "Saving" : "I checked the label"}
          </button>
          {meta.failed && !meta.ready && (
            <div className="flex flex-col gap-1">
              <p role="status" className={`m-0 ${CAPTION}`}>Can&apos;t confirm this product right now.</p>
              <button type="button" onClick={() => setMeta((m) => ({ ...m, attempt: m.attempt + 1 }))} className={`h-11 self-start px-3 ${OFFER}`}>Try again</button>
            </div>
          )}
          {meta.state === "unavailable" && <p role="status" className={`m-0 ${CAPTION}`}>This food is not saved to your account yet. Try again in a moment.</p>}
        </>)}
    </div>
  );
}
