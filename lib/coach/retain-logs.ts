import type { CoachAction } from "@/lib/coach/actions";
import type { EvidenceByName } from "@/lib/coach/policy";
import { isFoodOfEntry } from "@/lib/coach/food-evidence";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { projectLogText, type LoggedConfirmationItem } from "@/lib/coach/log-confirmation";

export function retainRequestedLogs(
  request: string, actions: readonly CoachAction[], items: readonly LoggedConfirmationItem[], evidence: EvidenceByName,
): CoachAction[] {
  const match = /^(?:please\s+)?(?:log|i\s+(?:just\s+)?(?:ate|had))\s+(.+?)[.!]?$/i.exec(request.trim());
  if (!match || /[?!;\n"“”]|\b(?:if|unless|would|could|will|might|not|never|don't|then|because|but|also|instead)\b/i.test(request)) return [];
  const body = match[1].replace(/[.!]$/, "").trim();
  const known = items.filter((i) => i.foodRefId && Number.isFinite(i.grams) && i.grams > 0
    && Object.entries(evidence).some(([n, e]) => isFoodOfEntry(e, i.foodRefId) && catalogNameMatches(n, i.name)));
  const authorized = /^\d+(?:\.\d+)?\s*(?:g|grams?)\b/i.test(body)
    ? projectLogText(`Logged ${body}.`, known, evidence).confirmed
    : known.filter((i) => projectLogText(`Logged ${i.grams} g ${body.replace(/^(?:a|an|some)\s+/i, "")}.`, [i], evidence).confirmed.length === 1);
  return actions.filter((a) => a.kind === "log_meal" && a.items.length > 0
    && a.items.every((i) => authorized.some((h) => h.foodRefId === i.foodRefId && h.name === i.name && h.grams === i.grams && h.slot === a.slot && h.at === a.at)));
}
