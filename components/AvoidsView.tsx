"use client";

import { useEffect, useRef, useState } from "react";
import AvoidRules from "@/components/AvoidRules";
import RuleReviewCard from "@/components/RuleReviewCard";
import { loadDiet, saveDiet, type DietState } from "@/lib/foods/diet-client";
import AvoidImpact, { FOOD_SETTINGS_ID } from "@/components/AvoidImpact";
import { UnreadableRuleNotice } from "@/components/DietRuleNotices";
import HalalKosherNote from "@/components/HalalKosherNote";
import StillBlocked from "@/components/StillBlocked";
import { loadConstraints } from "@/lib/constraints-client";
import { withRules, type RulesLeft } from "@/lib/profile/choice-rules";
import { CONSTRAINT_SAVE_WARNING, settleDietRules } from "@/lib/profile/choice-rules-client";
import { PREFERENCE_FLAGS, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Notice from "@/components/ui/Notice";
import Button from "@/components/ui/Button";

const DIET_LABELS: Record<string, string> = {
  vegetarian: "Vegetarian", vegan: "Vegan", pescatarian: "Pescatarian", no_pork: "No pork",
  no_beef: "No beef", halal: "Halal", kosher: "Kosher", no_shellfish: "No shellfish",
  no_eggs: "No eggs", no_soy: "No soy", no_peanuts: "No peanuts", low_fodmap: "Low FODMAP",
};

type Flags = readonly PreferenceFlag[];
export function DietStyleCard({ onRulesChanged }: { onRulesChanged?: () => void }) {
  const [ui, setUi] = useState<{ state: DietState | null; draft: PreferenceFlag[] | null; confirming: boolean; saving: boolean; error: string | null; attempt: number }>({
    state: null, draft: null, confirming: false, saving: false, error: null, attempt: 0,
  });
  const [rules, setRules] = useState<{ left?: RulesLeft; unsaved?: boolean }>({});
  /** Choices whose rules did not save, or still wait for an answer. The next change of a rule takes them along. */
  const open = useRef<Flags>([]);
  const feedback = useActionFeedback();
  useEffect(() => {
    let active = true;
    void loadDiet().then((state) => active && setUi((u) => ({ ...u, state, error: null })))
      .catch(() => active && setUi((u) => ({ ...u, error: "Could not load diet settings. Try again." })));
    return () => { active = false; };
  }, [ui.attempt]);

  const { state, draft, confirming, saving, error } = ui;
  const flags = state?.dietPrefs?.flags ?? [], visible = flags.filter((f) => DIET_LABELS[f]), chosen = draft ?? [];
  /** The diet is saved, and now the food rules follow it. A second try only asks: somebody can have added the rule again since. */
  async function followDiet(changed: Flags, now: Flags, load?: typeof loadConstraints) {
    const done = await settleDietRules(changed, now, open.current.length > 0, load);
    open.current = done.constraintsSaved && !done.left ? [] : changed;
    setRules(done.constraintsSaved ? { left: done.left } : { unsaved: true });
    if (done.constraintsSaved) onRulesChanged?.();
  }
  /** Call it before the diet is saved, so that the rules are read first, and what it gives back after. */
  async function readyRules(was: Flags, now: Flags): Promise<() => Promise<void>> {
    const changed = withRules(PREFERENCE_FLAGS.filter((f) => was.includes(f) !== now.includes(f)));
    if (changed.length === 0) return async () => {};
    const seen = await loadConstraints();
    return () => followDiet([...new Set([...open.current, ...changed])], now, async () => seen);
  }
  async function save() {
    if (!state || saving) return;
    setUi((u) => ({ ...u, saving: true, error: null }));
    const prev = PREFERENCE_FLAGS.filter((f) => flags.includes(f)); let savedRev = state.rev;
    const failureMessage = (c: unknown) => (c instanceof Error ? c.message : "Could not save diet settings.");
    await feedback.run(async () => {
      const follow = await readyRules(prev, chosen), next = await saveDiet(chosen, state.rev); savedRev = next.rev;
      setUi((u) => ({ ...u, state: next, draft: null, confirming: false }));
      await follow(); return next;
    }, {
      kind: "change", successMessage: "Diet style changed.", failureMessage,
      undo: { action: () => {
        setUi((u) => ({ ...u, saving: true }));
        void feedback.run(async () => { const follow = await readyRules(chosen, prev), restored = await saveDiet(prev, savedRev); setUi((u) => ({ ...u, state: restored })); await follow(); return restored; },
          { kind: "change", confirm: "notice", successMessage: "Diet style restored.", failureMessage }).finally(() => setUi((u) => ({ ...u, saving: false })));
      } },
    });
    setUi((u) => ({ ...u, saving: false }));
  }

  return (
    <section className={`surface flex flex-col gap-3 p-4 ${feedback.controlProps.className}`} aria-label="Diet style" data-feedback-state={feedback.controlProps["data-feedback-state"]}>
      <h2 className="m-0 text-caption font-medium text-charcoal">Diet style</h2>
      {!state && !error && <p className="m-0 text-caption text-graphite">Checking your diet settings…</p>}
      {!state && error && <Button variant="tertiary" className="self-start" onClick={() => setUi((u) => ({ ...u, error: null, attempt: u.attempt + 1 }))}>Retry</Button>}
      {state && (visible.length ? <div className="flex flex-wrap gap-2">{visible.map((f) => <span key={f} className="pill px-3 py-2 text-caption text-graphite">{DIET_LABELS[f]}</span>)}</div>
        : !state.unreadable && <Notice tone="neutral" title="No diet style selected." />)}
      {state?.unreadable && <UnreadableRuleNotice />}
      {/* A save can leave a separate halal or kosher profile as the only one, so the note asks again after it. */}
      {state && <HalalKosherNote key={state.rev} flags={draft ?? flags} />}
      {state && draft === null && <Button variant="secondary" className="self-start" onClick={() => setUi((u) => ({ ...u, draft: PREFERENCE_FLAGS.filter((f) => flags.includes(f)), error: null }))}>Edit diet style and exclusions</Button>}
      {draft !== null && <>
        <div role="group" aria-label="Diet style and exclusions" className="grid grid-cols-2 gap-2">
          {PREFERENCE_FLAGS.map((f) => <Button key={f} disabled={saving} block aria-pressed={chosen.includes(f)} variant={chosen.includes(f) ? "primary" : "tertiary"}
            onClick={() => setUi((u) => ({ ...u, confirming: false, draft: chosen.includes(f) ? chosen.filter((i) => i !== f) : [...chosen, f] }))}>{DIET_LABELS[f]}</Button>)}
        </div>
        {confirming && <p role="status" className="m-0 text-caption text-graphite">
          Confirm future suggestions use: {chosen.length ? chosen.map((f) => DIET_LABELS[f]).join(", ") : "no selected diet flags"}. Existing food logs stay as recorded.
        </p>}
        <div className="flex gap-2">
          <Button variant={confirming ? "primary" : "secondary"} status={saving ? "pending" : undefined} onClick={() => (confirming ? void save() : setUi((u) => ({ ...u, confirming: true })))}>
            {confirming ? "Confirm change" : "Review change"}
          </Button>
          <Button variant="tertiary" disabled={saving} onClick={() => setUi((u) => ({ ...u, draft: null, confirming: false, error: null }))}>Cancel</Button>
        </div>
      </>}
      {error && <Notice tone="error" title={error} />}
      {rules.left && <StillBlocked key={`left-${rules.left.rev}`} left={rules.left} onChanged={onRulesChanged} onDone={() => { open.current = []; setRules({}); }} />}
      {rules.unsaved && <Notice tone="error" title={CONSTRAINT_SAVE_WARNING}
        action={{ label: "Try again", onClick: () => void feedback.run(() => followDiet(open.current, PREFERENCE_FLAGS.filter((f) => flags.includes(f))), { kind: "change" }) }} />}
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    </section>
  );
}

export default function AvoidsView() {
  const [rulesVersion, setRulesVersion] = useState(0);
  return <>
    <AvoidImpact /><RuleReviewCard onCompleted={() => setRulesVersion((v) => v + 1)} />
    <div id={FOOD_SETTINGS_ID} tabIndex={-1} aria-label="Food settings" className="flex scroll-mt-4 flex-col gap-4 outline-none">
      <div className="shell"><DietStyleCard onRulesChanged={() => setRulesVersion((v) => v + 1)} /></div><AvoidRules key={rulesVersion} />
    </div>
  </>;
}
