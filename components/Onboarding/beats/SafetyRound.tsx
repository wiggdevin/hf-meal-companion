"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Reveal from "@/components/Onboarding/beats/Reveal";
import ChoiceChips from "@/components/Onboarding/beats/ChoiceChips";
import { BeatNote, BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import DietaryProfilePicker from "@/components/Onboarding/DietaryProfilePicker";
import { FIELD_CLASS } from "@/components/Onboarding/facts/FactQuestion";
import { APP_NAME } from "@/lib/brand";
import { CLINICIAN_ADVICE_FIRST_NOTE } from "@/lib/policy/profiles/condition-packs";
import type { MedicineKind, PregnancyAnswer, SafetyPick, SafetyRound as SafetyRoundAnswer } from "@/components/Onboarding/v2/plan-answers";

const PICKS: { value: SafetyPick; label: string }[] = [
  { value: "allergy", label: "Food allergy" }, { value: "pregnancy", label: "Pregnant or breastfeeding" },
  { value: "medicine", label: "Medicine that affects food" }, { value: "condition", label: "A health condition" },
  { value: "clinician_diet", label: "A diet a clinician set for me" },
];
const PREGNANCY: { value: PregnancyAnswer; label: string }[] = [
  { value: "pregnant", label: "Pregnant" }, { value: "breastfeeding", label: "Breastfeeding" }, { value: "trying_to_conceive", label: "Trying to get pregnant" },
];
const MEDICINES: { value: MedicineKind; label: string }[] = [
  { value: "glp1", label: "GLP-1 (like Ozempic, Wegovy, Mounjaro, Zepbound)" }, { value: "warfarin", label: "Warfarin" },
  { value: "maoi", label: "An MAOI" }, { value: "thyroid", label: "Thyroid medicine (levothyroxine)" },
  { value: "insulin", label: "Insulin or a sulfonylurea" }, { value: "other", label: "Something else" },
];
const CONDITION_MAX = 64;
export type SafetyRoundResult = SafetyRoundAnswer & { rulesEdited: boolean };
const FollowUp = ({ id, open, children }: { id: string; open: boolean; children: ReactNode }) => (
  <Reveal id={id} open={open}><div className="-mx-1 flex flex-col gap-2 px-1 py-1">{children}</div></Reveal>
);

export default function SafetyRound({ initial, note, onDone, busy = false, onEditorUsed, onWritingChange }: {
  initial: SafetyRoundAnswer | null; note?: string | null; onDone: (result: SafetyRoundResult) => void;
  busy?: boolean; onEditorUsed?: () => void; onWritingChange?: (writing: boolean) => void;
}) {
  const [picks, setPicks] = useState<SafetyPick[]>(initial?.picks ?? []); const [pregnancy, setPregnancy] = useState<PregnancyAnswer | null>(initial?.pregnancy ?? null);
  const [medicines, setMedicines] = useState<MedicineKind[]>(initial?.medicines ?? []); const [conditionText, setConditionText] = useState(initial?.conditionText ?? "");
  const [editorOpen, setEditorOpen] = useState(false); const [edited, setEdited] = useState(false);
  const [rules, setRules] = useState<{ pending: boolean; error: string | null }>({ pending: false, error: null });
  const onWriteState = useCallback((state: { pending: boolean; error: string | null }) => setRules(state), []);
  useEffect(() => { onWritingChange?.(rules.pending); return () => onWritingChange?.(false); }, [rules.pending, onWritingChange]);
  const conditionId = useId();
  const has = (pick: SafetyPick) => picks.includes(pick);
  const toggle = <T,>(set: (fn: (cur: T[]) => T[]) => void) => (v: T) => set((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v]));
  const writing = rules.pending;
  const ready = picks.length > 0 && (!has("pregnancy") || pregnancy !== null) && (!has("medicine") || medicines.length > 0);
  const finish = () => {
    if (!ready || busy || writing) return;
    onDone({ picks, pregnancy: has("pregnancy") ? pregnancy : null, medicines: has("medicine") ? medicines : [],
      conditionText: has("condition") ? conditionText.trim().slice(0, CONDITION_MAX) : "", rulesEdited: edited });
  };

  return <div className="flex w-full flex-col gap-4" data-testid="safety-round">
    {note && <BeatNote live>{note}</BeatNote>}
    <BeatQuestion>Before we pick foods: does anything here apply to you?</BeatQuestion>
    <Button size="lg" block variant={picks.length > 0 ? "secondary" : "primary"} disabled={busy || writing}
      onClick={() => { if (!writing) onDone({ picks: [], pregnancy: null, medicines: [], conditionText: "", rulesEdited: edited }); }}>
      No, none of these
    </Button>
    <p className="m-0 pt-2 text-caption text-graphite">Or tap any that apply</p>
    <ChoiceChips label="Applies to me" multiple block options={PICKS} value={picks} onChange={toggle(setPicks)} disabled={writing} />
    <FollowUp id="safety-allergy" open={has("allergy")}>
      <BeatQuestion>Which allergies? We&rsquo;ll keep these out of every plan.</BeatQuestion>
      <BeatNote>Always check labels yourself. {APP_NAME} can&rsquo;t see cross-contact.</BeatNote>
    </FollowUp>
    <FollowUp id="safety-pregnancy" open={has("pregnancy")}>
      <BeatQuestion>Which one?</BeatQuestion>
      <ChoiceChips label="Pregnancy" options={PREGNANCY} value={pregnancy} onChange={setPregnancy} />
      <BeatNote>{CLINICIAN_ADVICE_FIRST_NOTE}</BeatNote>
    </FollowUp>
    <FollowUp id="safety-medicine" open={has("medicine")}>
      <BeatQuestion>Which kind of medicine?</BeatQuestion>
      <ChoiceChips label="Medicine" multiple block options={MEDICINES} value={medicines} onChange={toggle(setMedicines)} />
      <BeatNote>{APP_NAME} does not change doses or timing. {CLINICIAN_ADVICE_FIRST_NOTE}</BeatNote>
    </FollowUp>
    <FollowUp id="safety-condition" open={has("condition")}>
      <label htmlFor={conditionId} className="font-display text-[28px] leading-[1.1] tracking-display-md text-charcoal">Thanks. Want to name it? This is optional.</label>
      <input id={conditionId} type="text" maxLength={CONDITION_MAX} value={conditionText} onChange={(e) => setConditionText(e.target.value)} className={FIELD_CLASS} autoComplete="off" />
      <BeatNote>{APP_NAME} doesn&rsquo;t change your plan for health conditions yet. {CLINICIAN_ADVICE_FIRST_NOTE} You can add food rules any time in Foods › Avoids.</BeatNote>
    </FollowUp>
    <FollowUp id="safety-clinician" open={has("clinician_diet")}>
      <BeatQuestion>Got it. Want to add the foods it rules out?</BeatQuestion>
      <BeatNote>Your clinician guides calorie changes. {APP_NAME} will plan meals that fit your rules.</BeatNote>
    </FollowUp>
    {(has("allergy") || has("medicine") || has("clinician_diet")) && <div className="flex flex-col gap-2">
      <Button variant="secondary" size="md" className="self-start" aria-expanded={editorOpen} disabled={writing}
        onClick={() => { setEditorOpen((o) => !o); setEdited(true); onEditorUsed?.(); }}>
        {editorOpen ? "Close the rule editor" : "Add food rules"}
      </Button>
      <Reveal id="safety-editor" open={editorOpen}><div className="matte-reset surface flex-col p-4"><DietaryProfilePicker onWriteState={onWriteState} /></div></Reveal>
    </div>}
    {rules.error && <BeatNote live>{rules.error}</BeatNote>}
    {picks.length > 0 && <Button variant="primary" size="lg" block disabled={!ready || busy || writing} onClick={finish}>
      {busy ? "Checking your rules…" : writing ? "Saving your rule…" : "Continue"}
    </Button>}
  </div>;
}
