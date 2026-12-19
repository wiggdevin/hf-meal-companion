"use client";
import Chip from "@/components/ui/Chip";
import { formatDelta, type ModeDelta } from "@/lib/shopping/budget-summary";
import { normalizePriceMode, PRICE_MODE_OPTIONS, type PriceMode } from "@/lib/shopping/pricing";

export type PriceModeSelectorProps = {
  value: PriceMode | undefined; onChange: (mode: PriceMode) => void; disabled?: boolean;
  showDescription?: boolean; label?: string; deltas?: readonly ModeDelta[]; currency?: string | null;
};

/** Price strategy chip group: Save money, Balanced, or Premium. */
export default function PriceModeSelector({
  value, onChange, disabled = false, showDescription = true, label = "Shopping price mode", deltas, currency = null,
}: PriceModeSelectorProps) {
  const current = normalizePriceMode(value);
  const activeOption = PRICE_MODE_OPTIONS.find((o) => o.value === current) ?? PRICE_MODE_OPTIONS[1];
  const deltaMap = deltas ? new Map(deltas.map((r) => [r.mode, r])) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="pill-in flex flex-wrap gap-1" role="group" aria-label={label}>
        {PRICE_MODE_OPTIONS.map((o) => {
          const entry = deltaMap?.get(o.value);
          const suffix = entry && o.value !== current ? ` · ${formatDelta(entry.delta, entry.same, currency)}` : "";
          return <Chip key={o.value} selected={current === o.value} disabled={disabled} onClick={() => onChange(o.value)}>
            {o.label}{suffix}
          </Chip>;
        })}
      </div>
      {showDescription && <p className="m-0 text-tiny text-muted">{activeOption.description}</p>}
    </div>
  );
}
