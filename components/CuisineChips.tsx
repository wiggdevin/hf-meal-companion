"use client";

import { Pill } from "@/components/Sheet";
import { CUISINES, CUISINE_LABELS, CUISINES_MAX, type CuisineKey } from "@/lib/profile/cuisines";

export const cuisineCount = (count: number): string =>
  count >= CUISINES_MAX ? `${CUISINES_MAX} of ${CUISINES_MAX} chosen. Turn one off to pick another.` : `${count} of ${CUISINES_MAX} chosen.`;

export default function CuisineChips({ value, onChange, label }: {
  value: readonly CuisineKey[]; onChange: (next: CuisineKey[]) => void; label: string;
}) {
  const full = value.length >= CUISINES_MAX;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {CUISINES.map((cuisine) => {
        const on = value.includes(cuisine);
        return (
          <Pill key={cuisine} active={on} disabled={!on && full}
            onClick={() => onChange(CUISINES.filter((k) => (k === cuisine ? !on : value.includes(k))))}>
            {CUISINE_LABELS[cuisine]}
          </Pill>
        );
      })}
    </div>
  );
}
