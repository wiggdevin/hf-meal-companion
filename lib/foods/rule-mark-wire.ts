import type { RuleMark } from "@/lib/types";

export function ruleMarkFromWire(value: unknown): RuleMark | null {
  if (!value || typeof value !== "object") return null;
  const { verdict, reason } = value as { verdict?: unknown; reason?: unknown };
  return (verdict === "blocked" || verdict === "unknown") && typeof reason === "string" && reason.trim()
    ? { verdict, reason } : null;
}
