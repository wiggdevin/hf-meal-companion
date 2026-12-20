"use client";
import { AnimatePresence } from "motion/react";
import { useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import DatePickerSheet, { formatFieldDate, validIsoDay } from "@/components/ui/DatePickerSheet";
import styles from "@/components/ui/DateField.module.css";

const noSub = () => () => {};
export default function DateField({ value, onChange, min, max, label, "aria-label": ariaLabel, "aria-describedby": describedBy,
  id, name, className = "", style, disabled = false, placeholder = "Choose a date", allowClear = false, today }: {
  value: string | null | undefined; onChange(value: string | null): void; min?: string | null; max?: string | null;
  label?: string; "aria-label"?: string; "aria-describedby"?: string; id?: string; name?: string;
  className?: string; style?: CSSProperties; disabled?: boolean; placeholder?: string; allowClear?: boolean; today?: string;
}) {
  const [open, setOpen] = useState(false), trigger = useRef<HTMLButtonElement>(null);
  const client = useSyncExternalStore(noSub, () => true, () => false);
  const iso = validIsoDay(value), shown = iso ? formatFieldDate(iso) : placeholder, fieldName = ariaLabel ?? label;
  const layout = className.split(/\s+/).filter((n) => n !== "well" && n !== "").join(" ");
  return <>
    <button ref={trigger} type="button" id={id} value={iso ?? ""} disabled={disabled}
      aria-label={fieldName ? `${fieldName}, ${iso ? shown : "no date chosen"}` : undefined} aria-describedby={describedBy}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
      className={`${styles.trigger} tap ${layout}`.trim()} style={style}>
      <span className={`${styles.value} ${iso ? "" : styles.placeholder}`.trim()}>{shown}</span>
      <svg className={styles.glyph} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
    </button>
    {name && <input type="hidden" name={name} value={iso ?? ""} />}
    {client && createPortal(<AnimatePresence>
      {open && <DatePickerSheet key="date-picker" title={fieldName ?? "Choose a date"} value={iso} min={min} max={max}
        allowClear={allowClear} today={today} onCommit={(n) => { if (n !== iso) onChange(n); }}
        onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }} />}
    </AnimatePresence>, document.body)}
  </>;
}
