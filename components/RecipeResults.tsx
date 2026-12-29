"use client";

import { useState } from "react";
import RecipeResultCard, { type RecipeActions } from "@/components/RecipeResultCard";
import type { Placement } from "@/components/recipes-hub/PutInMeal";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import Notice from "@/components/ui/Notice";
import HalalKosherNote from "@/components/HalalKosherNote";

export default function RecipeResults({
  recipes, status = "ready", error, onRetry, actions, favoriteIds = [], persistenceKey, limitations = [], placement, nested,
}: {
  recipes: RecipeCandidate[]; limitations?: string[]; nested?: boolean; status?: "loading" | "ready" | "error";
  error?: string; onRetry?: () => void; actions?: RecipeActions; favoriteIds?: string[]; persistenceKey?: string; placement?: Placement;
}) {
  const [expandedIds, setExpandedIds] = useState<string[]>(() => {
    if (!persistenceKey || typeof sessionStorage === "undefined") return [];
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(`recipe-expanded:${persistenceKey}`) ?? "[]");
      return Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : [];
    } catch { return []; }
  });
  function change(id: string, expanded: boolean) {
    const next = expanded ? [...new Set([...expandedIds, id])] : expandedIds.filter((v) => v !== id);
    setExpandedIds(next);
    if (persistenceKey && typeof sessionStorage !== "undefined") {
      try { sessionStorage.setItem(`recipe-expanded:${persistenceKey}`, JSON.stringify(next)); } catch { /* Optional storage. */ }
    }
  }
  if (status === "loading") return <p role="status">Finding complete recipes…</p>;
  if (status === "error") return <Notice tone="error" title={error ?? "Recipes could not load."} action={onRetry ? { label: "Retry", onClick: onRetry } : undefined} />;
  if (!recipes.length) return <div className="flex flex-col items-start gap-2">
    <Notice tone="neutral" title="No complete recipe matched this request and your current rules." action={onRetry ? { label: "Try again", onClick: onRetry } : undefined} />
    {limitations.length > 0 && <ul className="m-0 list-disc pl-5">{limitations.map((r, i) => <li key={i}>{r}</li>)}</ul>}
    <HalalKosherNote />
  </div>;
  return <div className="flex flex-col gap-3" aria-label="Recipe results">
    {recipes.map((r) => <RecipeResultCard key={r.revisionId} recipe={r} expanded={expandedIds.includes(r.revisionId)}
      onExpandedChange={(v) => change(r.revisionId, v)} favorite={favoriteIds.includes(r.recipeId)} actions={actions} placement={placement} nested={nested} />)}
  </div>;
}
