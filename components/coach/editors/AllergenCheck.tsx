"use client";
import { useState } from "react";
import type { BarcodeMatch } from "@/lib/barcode/client";
import AllergenFindingLines from "@/components/coach/editors/AllergenFindingLines";
import { EDITOR_META } from "@/components/coach/editors/DraftSlotPicker";
import { markAllergenChecked } from "@/lib/foods/allergen-check-client";
export default function AllergenCheck({ match }: { match: BarcodeMatch }) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "failed">("idle");
  const findings = match.policy.allergens ?? [];
  if (!findings.length) return null;
  const mark = async () => {
    setState("saving");
    try {
      const ok = await markAllergenChecked([match.foodRefId], true, {
        allergenKeys: findings.map((f) => f.allergen), expectedRevisions: { [match.foodRefId]: match.revisionId },
      });
      setState(ok ? "done" : "failed");
    } catch { setState("failed"); }
  };
  return <div className="flex flex-col gap-1" aria-label="Allergens on this label">
    <AllergenFindingLines findings={state === "done" ? findings.filter((f) => !f.checkable) : findings} />
    {findings.some((f) => f.checkable) && state !== "done" && <button type="button" onClick={mark} disabled={state === "saving"}
      className={`tap h-11 self-start px-1 ${EDITOR_META}`}>{state === "saving" ? "Saving" : "I checked the label"}</button>}
    {state === "done" && <span role="status" className={EDITOR_META}>Marked checked for this product.</span>}
    {state === "failed" && <span role="status" className={EDITOR_META}>Could not save — try again</span>}
  </div>;
}
