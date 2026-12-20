"use client";
import { useState } from "react";
import { EDITOR_META, EDITOR_SECTION } from "@/components/coach/editors/DraftSlotPicker";
import { parseGramsText } from "@/lib/log/grams";
export default function GramsField({ value, onGrams, label = "Exact grams" }: {
  value: number; onGrams: (grams: number) => void; label?: string;
}) {
  const [text, setText] = useState(String(value)), [seen, setSeen] = useState(value);
  if (value !== seen) { setSeen(value); if (parseGramsText(text) !== value) setText(String(value)); }
  return <label className="flex items-center justify-between gap-4">
    <span className={EDITOR_SECTION} aria-hidden="true">Exact grams</span>
    <span className="well flex h-11 w-28 shrink-0 items-center gap-2 px-3">
      <input value={text} inputMode="decimal" aria-label={label}
        onChange={(e) => { setText(e.target.value); const g = parseGramsText(e.target.value); if (g !== null) onGrams(g); }}
        onBlur={() => { if (parseGramsText(text) !== value) setText(String(value)); }}
        className="min-w-0 flex-1 bg-transparent text-right text-caption tabular-nums text-charcoal outline-none" />
      <span className={EDITOR_META}>g</span>
    </span>
  </label>;
}
