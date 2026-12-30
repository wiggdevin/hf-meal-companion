"use client";
import { useId, useState, type CSSProperties } from "react";
import Button from "@/components/ui/Button";
import { gramsForLevel, keepGrams, nearestLevel, PANTRY_LEVELS, shownGrams, type PantryLevelKey } from "@/lib/shopping/pantry-levels";

export type PantryLevelChipsProps = {
  itemName: string; grams: number | null; fullGrams: number | null; selectedLevel?: PantryLevelKey | null;
  disabled?: boolean; onSelectLevel: (level: PantryLevelKey, nextGrams: number, nextFullGrams: number) => void;
  onCustomGrams?: (grams: number | null) => void; onFocusCustom?: () => void;
  /** Report a typed pack size only on Apply or Enter: for a caller that saves at once, not into a draft. */
  packOnApply?: boolean;
};

/** Remaining-level chips (Full · 3/4 · Half · 1/4 · Almost out + Custom g). */
export default function PantryLevelChips({
  itemName, grams, fullGrams, selectedLevel, disabled = false, onSelectLevel, onCustomGrams, onFocusCustom,
  packOnApply = false,
}: PantryLevelChipsProps) {
  const idBase = useId().replace(/:/g, "");
  const [pending, setPending] = useState<PantryLevelKey | null>(null);
  const [packText, setPackText] = useState(() => (fullGrams ?? grams) ? String(shownGrams((fullGrams ?? grams)!)) : "");
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState(() => (grams !== null ? String(shownGrams(grams)) : ""));
  const active = pending ?? (selectedLevel !== undefined ? selectedLevel : nearestLevel(grams, fullGrams));

  // A held amount under 1 g that nobody retyped is saved as it is, not rounded up to a tenth.
  const typedGrams = (raw: string) => grams !== null && grams > 0 && grams < 1 && raw.trim() === String(shownGrams(grams))
    ? grams : keepGrams(Number(raw));
  const pick = (level: PantryLevelKey) => {
    setCustomOpen(false);
    if (fullGrams !== null && fullGrams > 0) {
      setPending(null); onSelectLevel(level, gramsForLevel(fullGrams, level), fullGrams); return;
    }
    const typed = packOnApply && pending !== null; // An open box can hold a size that is not saved yet.
    if (!typed && level === "full" && grams !== null && grams > 0) {
      const held = typedGrams(String(shownGrams(grams)));
      setPending(null); onSelectLevel("full", held, held); return;
    }
    setPending(level); if (!typed) setPackText(grams !== null && grams > 0 ? String(shownGrams(grams)) : "");
  };
  const applyPack = (raw: string, close: boolean) => {
    setPackText(raw); const n = Number(raw.trim());
    if (!pending || !Number.isFinite(n) || n <= 0) return;
    const size = typedGrams(raw);
    onSelectLevel(pending, gramsForLevel(size, pending), size);
    if (close) setPending(null);
  };
  const saveCustom = () => {
    if (!onCustomGrams) return;
    const raw = customText.trim(); if (!raw) { onCustomGrams(null); setCustomOpen(false); return; }
    const n = Number(raw); if (Number.isFinite(n) && n >= 0) { onCustomGrams(typedGrams(raw)); setCustomOpen(false); }
  };
  const box = (id: string, label: string, ph: string, val: string,
    set: (v: string) => void, go: () => void, cta: string, off: boolean) => (
    <div className="flex flex-wrap items-end gap-2">
      <label htmlFor={id} className="flex flex-1 flex-col gap-1 text-tiny text-muted">{label}
        <input id={id} type="text" inputMode="decimal" placeholder={ph} value={val} disabled={disabled}
          onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }}
          className="well min-h-11 px-3 text-caption text-charcoal" /></label>
      <Button type="button" variant="secondary" size="sm" disabled={off} onClick={go}>{cta}</Button>
    </div>
  );
  return <div className="flex flex-col gap-2">
    <div className="level-chips" role="group" aria-label={`${itemName} amount left`}>
      {PANTRY_LEVELS.map((o) => <button key={o.key} type="button" className="min-h-11" disabled={disabled}
        aria-pressed={active === o.key} onClick={() => pick(o.key)}>
        <span className="level-glyph" style={{ "--fill": `${o.fillPct}%` } as CSSProperties} aria-hidden="true" />
        <span>{o.label}</span></button>)}
      <button type="button" className="min-h-11" disabled={disabled} aria-pressed={customOpen} onClick={() => {
        setPending(null); if (onFocusCustom) { onFocusCustom(); return; }
        setCustomText(grams !== null ? String(shownGrams(grams)) : ""); setCustomOpen((o) => !o);
      }}><span>Custom g</span></button>
    </div>
    {pending && box(`${idBase}-pack`, "Full pack size? (g)", "e.g. 400", packText,
      packOnApply ? setPackText : (v) => applyPack(v, false), () => applyPack(packText, true), "Apply", disabled || !(Number(packText.trim()) > 0))}
    {customOpen && onCustomGrams && box(`${idBase}-custom`, `Custom grams for ${itemName}`, "g", customText,
      setCustomText, saveCustom, "Save", disabled)}
  </div>;
}
