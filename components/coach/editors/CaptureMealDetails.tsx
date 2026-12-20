"use client";
import { EDITOR_SECTION } from "@/components/coach/editors/DraftSlotPicker";
const FIELD = "well tap w-full px-4 py-3 text-body font-medium text-charcoal outline-none placeholder:text-muted";
const LABEL = "pl-1.5 text-tiny font-normal text-graphite";
export type CaptureDetails = { title: string; clock: string | null; saveAsRecipe: boolean };
export type CaptureDetailsSpec = { defaultTitle?: string; defaultClock: string; clockSource: "photo" | "slot" | "now"; nameLabel?: string };
export default function CaptureMealDetails({ spec, value, onChange }: {
  spec: CaptureDetailsSpec; value: CaptureDetails; onChange: (next: CaptureDetails) => void;
}) {
  const name = spec.nameLabel ?? "Meal name";
  return <div className="flex flex-col gap-3">
    <label className="flex flex-col gap-1.5"><span className={LABEL}>{name}</span>
      <input value={value.title} maxLength={80} aria-label={name} placeholder="Name this meal"
        onChange={(e) => onChange({ ...value, title: e.target.value })} className={FIELD} /></label>
    <label className="flex flex-col gap-1.5">
      <span className={LABEL}>Eaten at{spec.clockSource === "photo" ? " · From the photo" : ""}</span>
      <input type="time" aria-label="Eaten at" value={value.clock ?? spec.defaultClock}
        onChange={(e) => onChange({ ...value, clock: e.target.value || null })} className={FIELD} /></label>
    <button type="button" aria-pressed={value.saveAsRecipe} onClick={() => onChange({ ...value, saveAsRecipe: !value.saveAsRecipe })}
      className={`tap h-11 self-start px-1 text-left ${EDITOR_SECTION}`}>
      {value.saveAsRecipe ? "Also saving as a recipe" : "Save as recipe"}</button>
  </div>;
}
