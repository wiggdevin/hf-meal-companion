"use client";

import type { ReactNode } from "react";
import styles from "./ChoiceChips.module.css";

type ChipOption<T extends string | number> = { value: T; label: ReactNode; hint?: string };

export default function ChoiceChips<T extends string | number>({
  label, options, value, onChange, multiple = false, block = false, disabled = false,
}: {
  label: string; options: readonly ChipOption<T>[]; value: T | null | readonly T[];
  onChange: (value: T) => void; multiple?: boolean; block?: boolean; disabled?: boolean;
}) {
  const chosen = (option: T) => (Array.isArray(value) ? value.includes(option) : value === option);
  return <div role={multiple ? "group" : "radiogroup"} aria-label={label}
    className={block ? "flex w-full flex-col gap-2" : "flex flex-wrap gap-2"}>
    {options.map((opt) => {
      const on = chosen(opt.value);
      return <button key={String(opt.value)} type="button" role={multiple ? undefined : "radio"}
        aria-pressed={multiple ? on : undefined} aria-checked={multiple ? undefined : on}
        disabled={disabled} onClick={() => onChange(opt.value)}
        className={`${styles.chip} ${block ? styles.block : ""} text-body-sm font-medium text-charcoal`}>
        {on && <svg className={styles.check} viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>}
        <span>{opt.label}</span>
      </button>;
    })}
  </div>;
}
