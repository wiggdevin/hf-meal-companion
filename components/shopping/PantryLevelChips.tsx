"use client";

import { useId, useState, type CSSProperties } from "react";
import Button from "@/components/ui/Button";
import {
  gramsForLevel,
  nearestLevel,
  PANTRY_LEVELS,
  type PantryLevelKey,
} from "@/lib/shopping/pantry-levels";

export type PantryLevelChipsProps = {
  itemName: string;
  grams: number | null;
  fullGrams: number | null;
  /** Controlled level override (e.g. while editing a draft row before confirm). */
  selectedLevel?: PantryLevelKey | null;
  disabled?: boolean;
  /** Called whenever a level chip resolves to a gram amount (and optional full pack baseline). */
  onSelectLevel: (level: PantryLevelKey, nextGrams: number, nextFullGrams: number) => void;
  /** Called when custom grams are saved via the Custom g chip. */
  onCustomGrams?: (grams: number | null) => void;
  /** Optional hook for Custom g chip when the parent already renders a grams input. */
  onFocusCustom?: () => void;
};

/**
 * Partial remaining level chips (`Full · ¾ · Half · ¼ · Almost out` + `Custom g`) per Blueprint §3.4.
 * Uses `.level-chips` and `.level-glyph` from `app/jados-blueprint.css` with `--fill` custom property.
 */
export default function PantryLevelChips({
  itemName,
  grams,
  fullGrams,
  selectedLevel,
  disabled = false,
  onSelectLevel,
  onCustomGrams,
  onFocusCustom,
}: PantryLevelChipsProps) {
  const idBase = useId().replace(/:/g, "");
  const [pendingLevel, setPendingLevel] = useState<PantryLevelKey | null>(null);
  const [packText, setPackText] = useState(() => (fullGrams ?? grams) ? String(Math.round((fullGrams ?? grams)!)) : "");
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState(() => (grams !== null ? String(Math.round(grams)) : ""));

  const derived = selectedLevel !== undefined ? selectedLevel : nearestLevel(grams, fullGrams);
  const active = pendingLevel ?? derived;

  function pickLevel(level: PantryLevelKey) {
    setCustomOpen(false);
    if (fullGrams !== null && fullGrams > 0) {
      setPendingLevel(null);
      onSelectLevel(level, gramsForLevel(fullGrams, level), fullGrams);
      return;
    }
    if (level === "full" && grams !== null && grams > 0) {
      setPendingLevel(null);
      onSelectLevel("full", Math.round(grams), Math.round(grams));
      return;
    }
    // Fraction chosen with no known full pack size: ask once inline.
    setPendingLevel(level);
    setPackText(grams !== null && grams > 0 ? String(Math.round(grams)) : "");
  }

  function applyPackSize(raw: string, commitClose: boolean) {
    setPackText(raw);
    if (!pendingLevel) return;
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const baseline = Math.round(parsed);
    onSelectLevel(pendingLevel, gramsForLevel(baseline, pendingLevel), baseline);
    if (commitClose) setPendingLevel(null);
  }

  function saveCustom() {
    if (!onCustomGrams) return;
    const trimmed = customText.trim();
    if (trimmed === "") {
      onCustomGrams(null);
      setCustomOpen(false);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    onCustomGrams(Math.round(parsed));
    setCustomOpen(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="level-chips" role="group" aria-label={`${itemName} amount left`}>
        {PANTRY_LEVELS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            className="min-h-11"
            disabled={disabled}
            aria-pressed={active === opt.key}
            onClick={() => pickLevel(opt.key)}
          >
            <span
              className="level-glyph"
              style={{ "--fill": `${opt.fillPct}%` } as CSSProperties}
              aria-hidden="true"
            />
            <span>{opt.label}</span>
          </button>
        ))}
        <button
          type="button"
          className="min-h-11"
          disabled={disabled}
          aria-pressed={customOpen}
          onClick={() => {
            setPendingLevel(null);
            if (onFocusCustom) {
              onFocusCustom();
              return;
            }
            setCustomText(grams !== null ? String(Math.round(grams)) : "");
            setCustomOpen((open) => !open);
          }}
        >
          <span>Custom g</span>
        </button>
      </div>

      {pendingLevel && (
        <div className="flex flex-wrap items-end gap-2">
          <label htmlFor={`${idBase}-pack`} className="flex flex-1 flex-col gap-1 text-tiny text-muted">
            Full pack size? (g)
            <input
              id={`${idBase}-pack`}
              type="text"
              inputMode="numeric"
              placeholder="e.g. 400"
              value={packText}
              disabled={disabled}
              onChange={(event) => applyPackSize(event.target.value, false)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyPackSize(packText, true);
                }
              }}
              className="well min-h-11 px-3 text-caption text-charcoal"
            />
          </label>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || !(Number(packText.trim()) > 0)}
            onClick={() => applyPackSize(packText, true)}
          >
            Apply
          </Button>
        </div>
      )}

      {customOpen && onCustomGrams && (
        <div className="flex flex-wrap items-end gap-2">
          <label htmlFor={`${idBase}-custom`} className="flex flex-1 flex-col gap-1 text-tiny text-muted">
            Custom grams for {itemName}
            <input
              id={`${idBase}-custom`}
              type="text"
              inputMode="numeric"
              placeholder="g"
              value={customText}
              disabled={disabled}
              onChange={(event) => setCustomText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  saveCustom();
                }
              }}
              className="well min-h-11 px-3 text-caption text-charcoal"
            />
          </label>
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={saveCustom}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}
