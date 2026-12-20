import type { RuleMark } from "@/lib/types";

const MAX_REASON = 500;
export function parseRuleMark(value: unknown): RuleMark | null {
  if (!value || typeof value !== "object") return null;
  const { verdict, reason } = value as { verdict?: unknown; reason?: unknown };
  const text = typeof reason === "string" ? reason.trim() : "";
  return (verdict === "blocked" || verdict === "unknown") && text && text.length <= MAX_REASON ? { verdict, reason: text } : null;
}
export const withRuleMark = <T extends { ruleMark?: RuleMark | null }>(row: T): T =>
  !row || typeof row !== "object" ? row : { ...row, ruleMark: parseRuleMark((row as { ruleMark?: unknown }).ruleMark) };
export const withRuleMarks = <T extends { ruleMark?: RuleMark | null }>(rows: T[]): T[] =>
  Array.isArray(rows) ? rows.map(withRuleMark) : rows;
