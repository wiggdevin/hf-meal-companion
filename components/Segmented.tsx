"use client";

import { useId } from "react";
import { motion, useReducedMotion } from "motion/react";
import { SPRINGS } from "@/lib/design/motion";

export const tabId = (value: string) => `tab-${value}`;

export default function Segmented<T extends string>({ label, options, value, onChange, panel }: {
  label: string; options: { value: T; label: string }[]; value: T; onChange: (next: T) => void; panel: string;
}) {
  const lens = useId();
  const reduceMotion = useReducedMotion();
  return (
    <div className="pill flex w-full min-w-0">
      <div role="tablist" aria-label={label} className="card-ink matte flex h-12 w-full items-center gap-0.5 rounded-full px-1">
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <button key={opt.value} type="button" role="tab" id={tabId(opt.value)} aria-selected={selected} aria-controls={panel}
              onClick={() => onChange(opt.value)} className="tap relative flex h-11 min-w-0 flex-1 items-center justify-center">
              {selected && <motion.span aria-hidden="true" layoutId={lens} className="matte-reset absolute inset-x-0 inset-y-0.5 rounded-full bg-white shadow-card"
                transition={reduceMotion ? { duration: 0 } : SPRINGS.snappy} />}
              <span className={`segment-label relative flex h-9 items-center justify-center px-3.5 text-[14px] font-semibold ${selected ? "text-primary" : "text-muted"}`}>{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
