"use client";
import { useState } from "react";
import { Pill } from "@/components/Sheet";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { accountHandle } from "@/lib/device/account";
import { confirmFoodPreference, confirmProfileInstance, type FacetConfirmation } from "@/lib/profile/instances-client";
import { FOOD_PREFERENCE_PROFILE_ID } from "@/lib/policy/profiles/food-preference-rule";
import { addAllergens } from "@/lib/constraints-client";
import { isMedicalItem, itemLabel, LEAVE_OUT_PROFILE_ID, NAMED_ALLERGEN_FACET, NAMED_ALLERGY_PROFILE_ID, needsOwnConfirmation } from "@/lib/policy/profiles/confirm-item";
import type { DietaryProfileProposalBlockV1 } from "@/lib/coach/ui-blocks";
const CAPTION = "text-tiny font-normal text-muted";
export default function DietaryProfileProposalBlock({ block }: { block: DietaryProfileProposalBlockV1 }) {
  const [dismissed, setDismissed] = useState(false), [blanketDone, setBlanketDone] = useState(false);
  const [busy, setBusy] = useState(false), [confirmedFacets, setConfirmedFacets] = useState<ReadonlySet<string>>(new Set());
  const [notOn, setNotOn] = useState<readonly string[]>([]);
  const feedback = useActionFeedback();
  // Allergies by name live with the allergens of the food rules.
  const named = block.profileId === NAMED_ALLERGY_PROFILE_ID, choice = block.profileId === LEAVE_OUT_PROFILE_ID;
  // A card of an old message can have a rule with an empty place ("contains_allergen:<name>"). Saved, it would leave every food unchecked.
  const items = block.items.filter((i) => !i.facet.includes("<"));
  const own = items.filter((i) => needsOwnConfirmation(block, i));
  const blanket = items.filter((i) => !needsOwnConfirmation(block, i));
  const remainingOwn = own.filter((i) => !confirmedFacets.has(i.facet));
  /** Returns the facets that were saved but not switched on: a rule with a time limit stays off until it has its dates. */
  async function write(confirmations: FacetConfirmation[]): Promise<string[]> {
    const item = block.items[0];
    if (named) { await addAllergens(confirmations.map((c) => c.facet.slice(NAMED_ALLERGEN_FACET.length)), { account: accountHandle() }); return []; }
    if (choice) { await (await import("@/lib/profile/leave-out-client")).leaveOut(confirmations.map((c) => c.facet), accountHandle()); return []; }
    if (block.profileId === FOOD_PREFERENCE_PROFILE_ID && (item.strength === "prefer" || item.strength === "avoid")) {
      await confirmFoodPreference(accountHandle(), item.facet.replace(/^food_named:/, ""), item.strength); return [];
    }
    const saved = await confirmProfileInstance(accountHandle(), block.profileId, confirmations);
    const off = new Set(saved?.rules.filter((rule) => rule.confirmation === "unconfirmed").map((rule) => rule.facet));
    return confirmations.map((c) => c.facet).filter((facet) => off.has(facet));
  }
  async function confirm(confirmations: FacetConfirmation[], isBlanket: boolean) {
    if (!confirmations.length) return;
    setBusy(true);
    const res = await feedback.run(() => write(confirmations), { kind: "commit", failureMessage: "That did not save. Try again." });
    if (res.ok) {
      setConfirmedFacets((cur) => new Set([...cur, ...confirmations.map((c) => c.facet)]));
      setNotOn((cur) => [...cur, ...res.value]);
      if (isBlanket) setBlanketDone(true);
    }
    setBusy(false);
  }
  if (!items.length) return null;
  if (dismissed) return <p className={`meal-card ml-4 m-0 px-4 py-3 ${CAPTION}`}>Not added.</p>;
  const showBlanket = !blanketDone && blanket.length > 0, untouched = !blanketDone && confirmedFacets.size === 0;
  const done = (blanketDone || !blanket.length) && !remainingOwn.length;
  const pendingStyle = done ? undefined : {
    outline: "1px solid var(--color-feedback-pending)",
    boxShadow: "0 0 18px color-mix(in srgb, var(--color-feedback-pending) 24%, transparent)",
  };
  return <>
    <div className={`meal-card ml-4 ${feedback.controlProps.className}`} data-block-id={block.id}
      data-feedback-state={feedback.controlProps["data-feedback-state"]} style={pendingStyle}>
      <div className="meal-card-in flex-col gap-2 p-3">
        <h3 className="m-0 text-caption font-semibold text-on-charcoal">{block.label}</h3>
        {block.do.length > 0 && <p className={`m-0 ${CAPTION}`}>{`Do: ${block.do.join(" ")}`}</p>}
        {block.dont.length > 0 && <p className={`m-0 ${CAPTION}`}>{`Don’t: ${block.dont.join(" ")}`}</p>}
        {(showBlanket || untouched) && <div className="flex gap-2">
          {showBlanket && <Pill active={false} disabled={busy}
            onClick={() => void confirm(blanket.map((i) => ({ facet: i.facet, confirmed: true })), true)}>Yes, add this</Pill>}
          {untouched && <Pill active={false} disabled={busy} onClick={() => setDismissed(true)}>Not now</Pill>}
        </div>}
        {remainingOwn.length > 0 && <div className="flex flex-col gap-2">
          <p className={`m-0 ${CAPTION}`}>
            {own.some(isMedicalItem) ? "Your clinician’s advice comes first." : "Each rule applies only once you confirm it."}
          </p>
          {remainingOwn.map((item) => <div key={item.facet} className="flex items-center justify-between gap-3">
            <span className={CAPTION}>{itemLabel(item)}</span>
            <button type="button" disabled={busy} aria-label={`Confirm ${itemLabel(item)}`}
              onClick={() => void confirm([{ facet: item.facet, confirmed: true }], false)}
              className="tap min-h-11 text-tiny font-normal text-charcoal underline disabled:opacity-40">Confirm</button>
          </div>)}
        </div>}
        {notOn.length > 0 && <p className={`m-0 ${CAPTION}`}>{notOn.length === 1
          ? `Saved, but not on yet: ${itemLabel({ facet: notOn[0] })}. This rule needs dates, and the app cannot set them yet, so it blocks no food.`
          : `${notOn.length} rules are saved, but not on yet. They need dates, and the app cannot set them yet, so they block no food.`}</p>}
        {done && notOn.length === 0 && <p className={`m-0 ${CAPTION}`}>{named || choice ? "Added to your food rules. You can remove it in Foods › Avoids." : "Added to your profile."}</p>}
      </div>
    </div>
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </>;
}
