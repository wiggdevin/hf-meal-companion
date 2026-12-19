"use client";

import { CHIP_FILL, CHIP_PICKED } from "@/components/Onboarding/facts/chip-fill";
import { PREFER_NOT_TO_SAY_NOTE, type SexAnswer } from "@/components/Onboarding/facts/types";

const OPTIONS: { value: SexAnswer; label: string }[] = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "unspecified", label: "Prefer not to say" },
];

export function SexChipRow({ value, onSelect, question }: { value?: SexAnswer; onSelect: (value: SexAnswer) => void; question?: string }) {
  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className={question ? "m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal" : "m-0 text-body font-normal text-charcoal"}>
        {question ?? "Now the boring part, for the math — are you male or female?"}
      </h2>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Sex">
        {OPTIONS.map((o) => (
          <button key={o.value} type="button" onClick={() => onSelect(o.value)} aria-pressed={value === o.value}
            data-pressed={value === o.value}
            className={`${value === o.value ? CHIP_PICKED : `${CHIP_FILL} text-charcoal`} min-h-12 min-w-0 flex-1 basis-0 rounded-full px-3 text-center text-body-sm font-medium`}>
            {o.label}
          </button>
        ))}
      </div>
      {value === "unspecified" && <p className="m-0 text-tiny font-normal text-muted" role="status">{PREFER_NOT_TO_SAY_NOTE}</p>}
    </div>
  );
}
