"use client";

import { toCents, type DiscoverFilter } from "@/lib/social/discover";

const CHIPS: readonly { id: Exclude<DiscoverFilter, "all">; label: string }[] = [
  { id: "under_8", label: "Under $8" }, { id: "high_protein", label: "High protein" },
  { id: "quick", label: "Quick" }, { id: "routines", label: "Routines" },
  { id: "sweet", label: "Sweet" }, { id: "salty", label: "Salty" },
];

export default function DiscoverChips({
  activeFilter, customMaxPrice, onFilterChange,
}: {
  activeFilter: DiscoverFilter; customMaxPrice: string;
  /** `price` is given when the chip also clears the typed price. */
  onFilterChange: (next: DiscoverFilter, price?: string) => void;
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
                if (isUnder) onFilterChange(pressed ? "all" : "under_8", pressed ? "" : undefined);
                else onFilterChange(activeFilter === c.id ? "all" : c.id);
              }}
            >{isUnder ? underLabel : c.label}</button>
          );
        })}
      </div>
    </div>
  );
}
