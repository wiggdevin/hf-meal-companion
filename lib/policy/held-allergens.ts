/** Shared copy helpers for W2a held allergen rows (never read as clear or blocked). */
import { HELD_ALLERGEN_TEXT } from "@/lib/policy/allergen-holds";
import type { AllergenFinding, StoredAllergenEvidence } from "@/lib/policy/allergens";
import { ruleLabel } from "@/lib/reference";

export const heldAllergenKeys = (evidence: Readonly<Record<string, StoredAllergenEvidence>>): string[] =>
  Object.keys(evidence).filter((k) => evidence[k]?.held === true).sort();
export const heldAllergenLine = (allergenLabel: string): string => `${allergenLabel}: ${HELD_ALLERGEN_TEXT}`;
export function unknownAllergenFragment(
  findings: readonly Pick<AllergenFinding, "allergen" | "outcome" | "text">[],
): string | null {
  const unknown = findings.filter((f) => f.outcome === "unknown");
  if (unknown.length === 0) return null;
  const held = unknown.filter((f) => f.text === HELD_ALLERGEN_TEXT)
    .map((f) => `${heldAllergenLine(ruleLabel(f.allergen))}.`);
  const open = unknown.filter((f) => f.text !== HELD_ALLERGEN_TEXT).map((f) => f.allergen.replace(/_/g, " "));
  return [open.length > 0 ? `cannot be checked for ${open.join(", ")}.` : "needs review.", ...held].join(" ");
}
