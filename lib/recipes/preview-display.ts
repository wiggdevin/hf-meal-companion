import type { AdaptationIssue } from "@/lib/recipes/adapt";

const ISSUE_SUMMARY = [
  ["retention_unknown", "Cooked nutrient retention is not measured"],
  ["purchase_conversion", "raw grocery amounts are not measured"],
  ["yield_unknown", "finished yield is not measured"],
  ["nutrition_unknown", "some nutrient values are missing"],
  ["mass_unknown", "some ingredient masses are missing"],
  ["food_identity", "some ingredients lack a verified food identity"],
  ["ingredient_quantity", "some ingredient quantities are unusable"],
] as const;

export const displayAmount = (value: number, digits = 1) =>
  Number(value.toFixed(digits)).toLocaleString("en-US", { maximumFractionDigits: digits });

export function distinctEvidenceIssues(issues: readonly AdaptationIssue[]): AdaptationIssue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = issue.code === "retention_unknown" || issue.code === "nutrition_unknown"
      ? `${issue.code}:${issue.ingredientSeq ?? issue.message}`
      : `${issue.code}:${issue.ingredientSeq ?? ""}:${issue.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function evidenceSummary(issues: readonly AdaptationIssue[]): string {
  const codes = new Set(issues.map((i) => i.code));
  const parts = ISSUE_SUMMARY.filter(([code]) => codes.has(code)).map(([, text]) => text);
  return parts.length ? `${parts.join("; ")}.` : "Evidence needs review.";
}

export function displayMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}
