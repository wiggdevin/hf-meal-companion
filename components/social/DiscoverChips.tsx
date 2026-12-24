"use client";

import type { SocialPostView } from "@/lib/social/types";

export type DiscoverFilter = "all" | "under_8" | "high_protein" | "quick" | "routines" | "sweet" | "salty";
const CHIPS: readonly { id: Exclude<DiscoverFilter, "all">; label: string }[] = [
  { id: "under_8", label: "Under $8" }, { id: "high_protein", label: "High protein" },
  { id: "quick", label: "Quick" }, { id: "routines", label: "Routines" },
  { id: "sweet", label: "Sweet" }, { id: "salty", label: "Salty" },
];

const toCents = (maxPrice: string): number | null => {
  const num = maxPrice.trim() === "" ? NaN : Number(maxPrice);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : null;
};
export function filterDiscoverPosts(posts: SocialPostView[], filter: DiscoverFilter, maxPrice: string): SocialPostView[] {
  const maxCents = toCents(maxPrice);
  const out = posts.filter((p) => {
    if (maxCents !== null && (p.mealCostCents == null || p.mealCostCents > maxCents)) return false;
    switch (filter) {
      // A price typed in "Max $" takes the place of $8, and the line above already applied it.
      case "under_8": return maxCents !== null || (p.mealCostCents != null && p.mealCostCents <= 800);
      case "high_protein": return (p.recipePayload?.proteinG ?? 0) >= 30 || p.tags.some((t) => /protein/i.test(t));
      case "quick":
        // "breakfast", "2026" and "120g-protein" say nothing about time.
        return p.tags.some((t) => /quick|\b(fast|express)\b|(^|\D)(15|20) ?min/i.test(t.replace(/[_-]/g, " ")))
          || /\b(quick|fast|15[\s-]?min|20[\s-]?min)\b/i.test(p.caption);
      case "routines": return p.kind === "routine";
      case "sweet": return p.tribe === "sweet";
      case "salty": return p.tribe === "salty";
      default: return true;
    }
  });
  return maxCents !== null || filter === "under_8"
    ? [...out].sort((a, b) => (a.mealCostCents ?? Number.MAX_SAFE_INTEGER) - (b.mealCostCents ?? Number.MAX_SAFE_INTEGER))
    : out;
}

export default function DiscoverChips({
  activeFilter, onFilterChange, customMaxPrice, onCustomMaxPriceChange,
}: {
  activeFilter: DiscoverFilter; onFilterChange: (next: DiscoverFilter) => void;
  customMaxPrice: string; onCustomMaxPriceChange: (value: string) => void;
}) {
  const hasCustom = toCents(customMaxPrice) !== null;
  const underLabel = hasCustom ? `Under $${customMaxPrice.trim()}` : "Under $8";
  return (
    <div className="discover-chips-bar">
      <div role="group" aria-label="Discover filters" className="discover-chips-scroll">
        {CHIPS.map((c) => {
          const isUnder = c.id === "under_8";
          const pressed = isUnder ? activeFilter === "under_8" || hasCustom : activeFilter === c.id;
          return (
            <button
              key={c.id} type="button" className="discover-chip min-h-11" aria-pressed={pressed}
              onClick={() => {
                if (isUnder) { onFilterChange(pressed ? "all" : "under_8"); if (pressed) onCustomMaxPriceChange(""); }
                else onFilterChange(activeFilter === c.id ? "all" : c.id);
              }}
            >{isUnder ? underLabel : c.label}</button>
          );
        })}
      </div>
    </div>
  );
}
