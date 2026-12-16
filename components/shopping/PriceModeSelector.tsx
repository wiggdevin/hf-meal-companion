"use client";

import Chip from "@/components/ui/Chip";
import { formatDelta, type ModeDelta } from "@/lib/shopping/budget-summary";
import { normalizePriceMode, PRICE_MODE_OPTIONS, type PriceMode } from "@/lib/shopping/pricing";

export type PriceModeSelectorProps = {
  value: PriceMode | undefined;
  onChange: (mode: PriceMode) => void;
  disabled?: boolean;
  /** Shows the plain-language explanation for the currently selected mode. */
  showDescription?: boolean;
  label?: string;
  /** Optional client-side mode deltas computed over existing quotes (Blueprint §3.6). */
  deltas?: readonly ModeDelta[];
  currency?: string | null;
};

/**
 * Shopping price strategy selector (JADOS 04a / Blueprint §3.6): Save money, Balanced, or Premium.
 * Uses Harvest tokens via `Chip` (>= 44px touch targets) and zero inline styles.
 */
export default function PriceModeSelector({
  value,
  onChange,
  disabled = false,
  showDescription = true,
  label = "Shopping price mode",
  deltas,
  currency = null,
}: PriceModeSelectorProps) {
  const current = normalizePriceMode(value);
  const activeOption = PRICE_MODE_OPTIONS.find((option) => option.value === current) ?? PRICE_MODE_OPTIONS[1];
  const deltaMap = deltas ? new Map(deltas.map((row) => [row.mode, row])) : null;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="pill-in flex flex-wrap gap-1" role="group" aria-label={label}>
        {PRICE_MODE_OPTIONS.map((option) => {
          const entry = deltaMap?.get(option.value);
          const suffix = entry && option.value !== current
            ? ` · ${formatDelta(entry.delta, entry.same, currency)}`
            : "";
          return (
            <Chip
              key={option.value}
              selected={current === option.value}
              disabled={disabled}
              onClick={() => onChange(option.value)}
            >
              {option.label}{suffix}
            </Chip>
          );
        })}
      </div>
      {showDescription && (
        <p className="m-0 text-tiny text-muted">{activeOption.description}</p>
      )}
    </div>
  );
}
