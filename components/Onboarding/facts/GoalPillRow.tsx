"use client";

import { APP_NAME } from "@/lib/brand";
import { CHIP_FILL, CHIP_PICKED } from "@/components/Onboarding/facts/chip-fill";
import type { Goal } from "@/components/Onboarding/facts/types";

const PILLS: { value: Goal; label: string }[] = [
  { value: "lose_fat", label: "Lose weight" },
  { value: "gain_muscle", label: "Build muscle" },
  { value: "recomp", label: "Lose fat and build muscle" },
  { value: "maintain", label: "Keep my weight" },
];

export function GoalPillRow({ value, onSelect, question }: { value?: Goal; onSelect: (value: Goal) => void; question?: string }) {
  return (
    <div className="flex w-full flex-col gap-3">
      <h2 className="m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal">
        {question ?? <>Hey. I&rsquo;m {APP_NAME}. What&rsquo;s your main goal right now?</>}
      </h2>
      {!question && <p className="m-0 text-caption text-graphite">Say it in your own words below, or tap a goal — we&rsquo;ll get you to a real first plan in a minute.</p>}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Goal">
        {PILLS.map((p) => (
          <button key={p.value} type="button" onClick={() => onSelect(p.value)} aria-pressed={value === p.value}
            data-pressed={value === p.value}
            className={`${value === p.value ? CHIP_PICKED : `${CHIP_FILL} text-charcoal`} min-h-12 rounded-full px-5 text-body font-medium`}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}
