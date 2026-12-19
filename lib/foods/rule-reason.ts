import type { RuleMark } from "@/lib/types";

export const namedRuleMark = (name: string, mark: RuleMark, fallback = "This food"): RuleMark => ({
  verdict: mark.verdict, reason: `${name.trim() || fallback} ${mark.reason.trim()}`,
});
