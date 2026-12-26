"use client";

import { useId } from "react";
import { BODY_FAT_SOURCES, type BodyFatSource } from "@/lib/types";
import GlassSelect from "@/components/ui/GlassSelect";

const LABELS: Record<BodyFatSource, string> = {
  dexa: "DEXA scan", inbody: "InBody scan", clinical_bia: "Clinic body-composition test",
  consumer_scale: "Bathroom scale", visual_estimate: "Estimated by eye or from a chart", typed_unknown: "A guess",
};
const MEASURED: ReadonlySet<BodyFatSource> = new Set(["dexa", "inbody", "clinical_bia"]);
type BodyFatProvenancePatch = { bodyFatSource: BodyFatSource | null; bodyFatMeasuredOn: string | null };
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export default function BodyFatSourceField({ source, measuredOn, onChange, fieldClass, fieldClassName, labelClassName, captionClassName }: {
  source: BodyFatSource | null; measuredOn: string | null; onChange: (patch: BodyFatProvenancePatch) => void;
  fieldClass: string; fieldClassName?: string; labelClassName: string; captionClassName: string;
}) {
  const id = useId(), measured = source !== null && MEASURED.has(source), field = fieldClassName ? `${fieldClass} ${fieldClassName}` : fieldClass;
  const pick = (raw: string) => {
    const next = (BODY_FAT_SOURCES as readonly string[]).includes(raw) ? (raw as BodyFatSource) : null;
    onChange({ bodyFatSource: next, bodyFatMeasuredOn: next !== null && MEASURED.has(next) ? measuredOn : null });
  };
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5"><span className={labelClassName}>Where is this number from?</span>
        <GlassSelect aria-label="Body fat source" aria-describedby={`${id}-help`} className={field} value={source ?? ""}
          onChange={pick} options={[{ value: "", label: "Not sure" }, ...BODY_FAT_SOURCES.map((k) => ({ value: k, label: LABELS[k] }))]} />
      </label>
      {measured && <label className="flex flex-col gap-1.5"><span className={labelClassName}>Scan date</span>
        {/* The phone's own date box: this form can be a dialog already, and no second one opens over it. A typed date can pass `max`, so a day to come counts as no date. */}
        <input type="date" className={field} max={localToday()} value={measuredOn ?? ""}
          onChange={(e) => onChange({ bodyFatSource: source, bodyFatMeasuredOn: e.target.value && e.target.value <= localToday() ? e.target.value : null })} />
      </label>}
      <p id={`${id}-help`} className={`mx-0 mb-0 -mt-2.5 ${captionClassName}`}>
        {measured && measuredOn === null ? "Add the scan date to use it."
          : "A DEXA, InBody or clinic scan from the last 6 months sets your starting burn from lean mass. Anything else uses your height, weight and age."}
      </p>
    </div>
  );
}
