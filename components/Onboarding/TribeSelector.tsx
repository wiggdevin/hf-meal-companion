"use client";

import Chip from "@/components/ui/Chip";
import type { TribeChoice } from "@/components/social/tribe-preference";

/** Optional Sweet vs Salty JADAS Tribe selector shown on onboarding completion. */
export default function TribeSelector({
  value,
  onChange,
  disabled = false,
}: {
  value: TribeChoice | null;
  onChange: (next: TribeChoice | null) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="surface flex w-full flex-col gap-2.5 rounded-[24px] p-4"
      data-testid="onboarding-tribe-selector"
    >
      <div className="flex flex-col gap-0.5">
        <p className="m-0 text-caption font-semibold text-charcoal">
          JADAS Tribe (optional)
        </p>
        <p className="m-0 text-tiny text-muted">
          Pick a vibe for the 18+ JADAS Community, or skip and keep Meal Companion private.
        </p>
      </div>
      <div
        role="group"
        aria-label="JADAS Tribe"
        className="pill-in flex gap-1.5 rounded-full p-1"
      >
        <Chip
          selected={value === "sweet"}
          disabled={disabled}
          onClick={() => onChange(value === "sweet" ? null : "sweet")}
        >
          Just A Dash Of Sugar · Sweet
        </Chip>
        <Chip
          selected={value === "salty"}
          disabled={disabled}
          onClick={() => onChange(value === "salty" ? null : "salty")}
        >
          Just A Dash Of Salt · Salty
        </Chip>
      </div>
    </div>
  );
}
