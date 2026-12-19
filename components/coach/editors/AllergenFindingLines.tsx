"use client";
import { HELD_ALLERGEN_TEXT } from "@/lib/policy/allergen-holds";
import { heldAllergenLine } from "@/lib/policy/held-allergens";
import { CROSS_CONTACT_NOTE } from "@/lib/policy/allergens";
import { ruleLabel } from "@/lib/reference";
type FindingLine = { allergen: string; outcome: "present" | "absent" | "unknown"; text: string };
const META = "text-tiny font-normal text-muted", LINE = "text-tiny font-normal text-warning";
export default function AllergenFindingLines({ findings }: { findings: readonly FindingLine[] }) {
  if (!findings.length) return null;
  return <>
    {findings.map((f) => <span key={f.allergen} role={f.outcome === "present" ? "alert" : undefined}
      className={f.outcome === "absent" ? META : LINE}>
      {f.text === HELD_ALLERGEN_TEXT ? heldAllergenLine(ruleLabel(f.allergen)) : f.text}</span>)}
    {findings.some((f) => f.outcome !== "present") && <span className={META}>{CROSS_CONTACT_NOTE}</span>}
  </>;
}
