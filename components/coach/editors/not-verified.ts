import type { SanityAnnotation } from "@/lib/log/sanity-types";
export type PolicyNotice = {
  verdict: "allowed" | "blocked" | "unverified";
  marks?: readonly { facet: string; source?: string; outcome: "present" | "absent" | "unknown" }[];
};
export const preferenceNotVerified = (sanity: SanityAnnotation | undefined, policy: PolicyNotice) =>
  sanity?.status === "unknown" && policy.verdict === "unverified"
  && policy.marks?.some((m) => m.outcome === "unknown" && m.facet !== "allergens") === true;
export const labelCheckNeeded = (policy: PolicyNotice) =>
  policy.verdict === "unverified" && (policy.marks?.some((m) =>
    m.outcome === "unknown" && (m.facet === "allergens" || (m.source === "floor" && m.facet !== "tuna_mercury"))) ?? true);
