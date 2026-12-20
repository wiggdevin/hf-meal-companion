"use client";

import CoachSuggestionCard from "@/components/CoachSuggestion";
import type { CoachDraft, CoachSuggestion } from "@/lib/coach/types";

export function draftForSuggestion(suggestion: CoachSuggestion, draft: CoachDraft | null): CoachDraft | null {
  if (!draft || suggestion.verdict !== "allowed") return null;
  const inDraft = draft.items.some((item) =>
    suggestion.foodRefId ? item.foodRefId === suggestion.foodRefId : item.name === suggestion.name);
  return inDraft ? draft : null;
}

export default function CoachSuggestions({ suggestions, draft, onOpenDraft }: {
  suggestions: CoachSuggestion[]; draft: CoachDraft | null; onOpenDraft: (draft: CoachDraft) => void;
}) {
  if (!suggestions.length) return null;
  return (
    <div className="flex flex-col gap-3" data-coach-suggestions="true">
      {suggestions.map((s, i) => {
        const draftForCard = draftForSuggestion(s, draft);
        return <CoachSuggestionCard key={`${s.name}-${i}`} suggestion={s}
          onLog={draftForCard ? () => onOpenDraft(draftForCard) : undefined} />;
      })}
    </div>
  );
}
