/** W2a hold helpers: stored source='jev' listed rows fail closed as `held: true`. */
import type { AllergenLevel, StoredAllergenEvidence } from "@/lib/policy/allergens";

export const HELD_ALLERGEN_TEXT = "Not verified. Evidence under review";
export const JEV_EVIDENCE_SOURCE = "jev";
export const storedEvidenceFromRow = (row: {
  level: AllergenLevel; labelComplete: boolean; source?: string | null;
}): StoredAllergenEvidence =>
  row.level === "listed" && row.source === JEV_EVIDENCE_SOURCE
    ? { level: "listed", labelComplete: row.labelComplete, held: true }
    : { level: row.level, labelComplete: row.labelComplete };
export const isDeterministicListed = (evidence: StoredAllergenEvidence | undefined): boolean =>
  evidence?.level === "listed" && evidence.held !== true;
