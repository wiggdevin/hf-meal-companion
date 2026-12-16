"use client";

import type { SocialPostView } from "@/lib/social/types";

export type DiscoverFilter =
  | "all"
  | "under_8"
  | "high_protein"
  | "quick"
  | "routines"
  | "sweet"
  | "salty";

const DISCOVER_CHIP_LIST: readonly { id: Exclude<DiscoverFilter, "all">; label: string }[] = [
  { id: "under_8", label: "Under $8" },
  { id: "high_protein", label: "High protein" },
  { id: "quick", label: "Quick" },
  { id: "routines", label: "Routines" },
  { id: "sweet", label: "Sweet" },
  { id: "salty", label: "Salty" },
];

export function filterDiscoverPosts(
  posts: SocialPostView[],
  activeFilter: DiscoverFilter,
  customMaxPrice: string,
): SocialPostView[] {
  const parsedMax = customMaxPrice.trim() === "" ? null : Number(customMaxPrice);
  const validMaxCents =
    parsedMax !== null && Number.isFinite(parsedMax) && parsedMax >= 0
      ? Math.round(parsedMax * 100)
      : null;

  const filtered = posts.filter((post) => {
    if (validMaxCents !== null) {
      if (post.mealCostCents == null || post.mealCostCents > validMaxCents) {
        return false;
      }
    }

    switch (activeFilter) {
      case "under_8":
        return post.mealCostCents != null && post.mealCostCents <= 800;
      case "high_protein":
        return (
          (post.recipePayload?.proteinG ?? 0) >= 30 ||
          post.tags.some((t) => /protein/i.test(t))
        );
      case "quick":
        return (
          post.tags.some((t) => /quick|fast|15|20|express/i.test(t)) ||
          /\b(quick|fast|15[\s-]?min|20[\s-]?min)\b/i.test(post.caption)
        );
      case "routines":
        return post.kind === "routine";
      case "sweet":
        return post.tribe === "sweet";
      case "salty":
        return post.tribe === "salty";
      case "all":
      default:
        return true;
    }
  });

  if (validMaxCents !== null || activeFilter === "under_8") {
    return [...filtered].sort(
      (a, b) => (a.mealCostCents ?? Number.MAX_SAFE_INTEGER) - (b.mealCostCents ?? Number.MAX_SAFE_INTEGER),
    );
  }
  return filtered;
}

export default function DiscoverChips({
  activeFilter,
  onFilterChange,
  customMaxPrice,
  onCustomMaxPriceChange,
}: {
  activeFilter: DiscoverFilter;
  onFilterChange: (next: DiscoverFilter) => void;
  customMaxPrice: string;
  onCustomMaxPriceChange: (value: string) => void;
}) {
  const underLabel =
    customMaxPrice.trim() !== "" && Number.isFinite(Number(customMaxPrice))
      ? `Under $${customMaxPrice.trim()}`
      : "Under $8";

  return (
    <div className="discover-chips-bar">
      <div
        role="group"
        aria-label="Discover filters"
        className="discover-chips-scroll"
      >
        {DISCOVER_CHIP_LIST.map((chip) => {
          const pressed =
            chip.id === "under_8"
              ? activeFilter === "under_8" || customMaxPrice.trim() !== ""
              : activeFilter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              className="discover-chip min-h-11"
              aria-pressed={pressed}
              onClick={() => {
                if (chip.id === "under_8") {
                  if (pressed) {
                    onFilterChange("all");
                    onCustomMaxPriceChange("");
                  } else {
                    onFilterChange("under_8");
                  }
                } else {
                  onFilterChange(activeFilter === chip.id ? "all" : chip.id);
                }
              }}
            >
              {chip.id === "under_8" ? underLabel : chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
