"use client";

import { useState } from "react";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { saveConstraints } from "@/lib/constraints-client";
import type { RulesLeft } from "@/lib/profile/choice-rules";
import { ruleLabel } from "@/lib/reference";

const PLURAL: Record<string, string> = { peanut: "peanuts", egg: "eggs" };
const without = (list: readonly string[], rule: string) => list.filter((r) => r !== rule);

/** A diet choice is off, but the account's own lists still block what it stood for. Nothing leaves them without a tap here. */
export default function StillBlocked({ left, onChanged, onDone }: { left: RulesLeft; onChanged?: () => void; onDone: () => void }) {
  const [now, setNow] = useState(left);
  const feedback = useActionFeedback(), busy = feedback.phase === "pending";
  const answered = (rule: string, at: RulesLeft) => {
    const rules = without(at.rules, rule);
    if (rules.length > 0) setNow({ ...at, rules }); else onDone();
  };
  const takeOff = (rule: string) => void feedback.run(async () => {
    const { avoid_allergens: allergens, banned_categories: categories } = now.profile;
    const saved = await saveConstraints({ baseRev: now.rev, ...(allergens.includes(rule)
      ? { avoidAllergens: without(allergens, rule) } : { bannedCategories: without(categories, rule) }) }, now.rev);
    if (saved.status === "error") throw new Error(saved.message);
    const at = { ...now, profile: saved.profile, rev: saved.rev };
    if (saved.status === "conflict" && [...saved.profile.avoid_allergens, ...saved.profile.banned_categories].includes(rule)) {
      setNow(at); throw new Error("Your rules changed elsewhere. Check them and try again.");
    }
    onChanged?.(); answered(rule, at);
  }, { kind: "commit", failureMessage: (e) => (e instanceof Error ? e.message : "That did not save. Try again.") });

  return <>
    <AutoHeight>
      <div className="flex flex-col gap-3">
        {now.rules.map((rule) => {
          const name = PLURAL[rule] ?? ruleLabel(rule).toLowerCase();
          return <div key={rule} className="flex flex-col gap-2">
            <Notice tone="attention" title={now.profile.avoid_allergens.includes(rule)
              ? `Your allergy list still blocks ${name}.` : `Your food rules still block ${name}.`} />
            <div className="flex gap-2">
              <Button variant="secondary" disabled={busy} aria-label={`Take it off: ${name}`} onClick={() => takeOff(rule)}>Take it off</Button>
              <Button variant="tertiary" disabled={busy} aria-label={`Keep it: ${name}`} onClick={() => answered(rule, now)}>Keep it</Button>
            </div>
          </div>;
        })}
      </div>
    </AutoHeight>
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </>;
}
