// Kept separate from lookup-lane.ts so client-safe graphs never pull grounded AI adapters in.
import type { SubjectRejectionReason } from "@/lib/coach/lookup-subject";
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";

export type LookupSource = { uri: string; title: string | null };
export type LookupRefusalReason = SubjectRejectionReason | "unresolved" | "unavailable";
export type LookupToolResult =
  | { ok: false; subject: string; refusal: LookupRefusalReason }
  | {
      ok: true; subject: string; resolvedName: string; foodRefId: string | null; brand: string | null;
      answer: string; sources: readonly LookupSource[]; webSearchQueries: number; evidence: StoredAllergenEvidence;
    };
