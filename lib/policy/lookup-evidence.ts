/** Lookup answers are web summaries, never label evidence: always cap to `no_evidence`. */
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";

export const capLookupEvidence = (): StoredAllergenEvidence => ({ level: "no_evidence", labelComplete: false });
