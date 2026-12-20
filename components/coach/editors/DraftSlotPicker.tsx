"use client";
import type { CSSProperties } from "react";
import EditorPill from "@/components/coach/editors/EditorPill";
import { SLOT_LABELS } from "@/lib/meals";
import type { SlotId } from "@/lib/types";
export const EDITOR_ROW: CSSProperties = { background: "var(--grad-card)", boxShadow: "var(--shadow-card)" };
export const EDITOR_PRIMARY: CSSProperties = { height: 52, boxShadow: "var(--shadow-button)" };
export const EDITOR_PRIMARY_CLASS = "text-body! font-medium!";
export const EDITOR_META = "text-tiny font-normal text-muted";
export const EDITOR_SECTION = "text-tiny font-normal text-graphite";
const SLOTS: { id: SlotId; label: string }[] = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `meal-${n}` as SlotId, label: `Meal ${n}` }));
export default function DraftSlotPicker({ value, onChange }: { value: SlotId; onChange: (slot: SlotId) => void }) {
  const options = SLOTS.some((s) => s.id === value) ? SLOTS : [{ id: value, label: SLOT_LABELS[value] }, ...SLOTS];
  return <div className="flex flex-col gap-2"><span className={EDITOR_SECTION}>Slot</span>
    <div className="flex flex-wrap gap-2">{options.map((s) => <EditorPill key={s.id} active={s.id === value}
      onClick={() => onChange(s.id)}>{s.label}</EditorPill>)}</div></div>;
}
