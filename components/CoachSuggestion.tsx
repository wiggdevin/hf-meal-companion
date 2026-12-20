"use client";

import Button from "@/components/ui/Button";
import type { CoachSuggestion as Suggestion } from "@/lib/coach/types";
import Disclosure from "@/components/ui/Disclosure";
import { reasonLabel } from "@/lib/policy/reason-words";

export default function CoachSuggestion({ suggestion, onLog }: { suggestion: Suggestion; onLog?: () => void }) {
  const blocked = suggestion.verdict === "blocked";
  return (
    <div className="shell">
      <div className="surface card-sm card-ivory flex flex-row items-center">
        <span className={`min-w-0 flex-1 truncate text-caption font-normal ${blocked ? "text-muted line-through" : "text-charcoal"}`}>
          {suggestion.name}
          {suggestion.grams !== null && <span className="font-normal text-muted"> · {suggestion.grams} g</span>}
        </span>
        {suggestion.verdict === "unverified" && (
          <Disclosure variant="row" size="sm" className="shrink-0 text-right"
            title={<span className="pill-in flex h-[30px] items-center px-2.5 text-tiny font-normal text-warning">Unverified</span>}
            bodyClassName="max-w-48 pt-1 text-left text-tiny text-muted">
            Could not verify this food against your food rules. This says nothing about its nutrition or taste.
          </Disclosure>
        )}
        {blocked && (
          <span className="shrink-0 text-tiny font-normal text-muted">
            {reasonLabel(suggestion.reason ?? "blocked", suggestion.reason ?? "blocked")}
          </span>
        )}
        {suggestion.verdict === "allowed" && onLog && (
          <Button variant="secondary" size="sm" onClick={onLog}>Log this</Button>
        )}
      </div>
    </div>
  );
}
