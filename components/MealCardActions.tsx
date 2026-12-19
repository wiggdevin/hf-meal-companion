"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { CLEAR_AT, DELETE_AT, trayStrength } from "@/lib/today/swipe-detents";
import styles from "@/components/MealCardActions.module.css";

export const SWIPE_SETTLE = "translate 280ms cubic-bezier(0.2, 0.9, 0.3, 1.12), width 280ms cubic-bezier(0.2, 0.9, 0.3, 1.12)";
const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

export default function MealCardActions({ label, revealed, settle, onClear, onDelete, onToggle, children }: {
  label: string; revealed: number; settle?: string; onClear: () => void; onDelete: () => void; onToggle?: () => void; children: ReactNode;
}) {
  const travel = Math.max(0, revealed);
  const clearOut = travel >= CLEAR_AT;
  const deleteOut = travel >= DELETE_AT;
  const strength = trayStrength(travel);
  const armed = travel > DELETE_AT + 12;
  const actionsRef = useRef<HTMLDivElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const focusClear = useRef(false);

  useEffect(() => {
    if (focusClear.current && deleteOut) { focusClear.current = false; clearRef.current?.focus(); return; }
    if (!clearOut && actionsRef.current?.contains(document.activeElement)) { focusClear.current = false; moreRef.current?.focus(); }
  }, [clearOut, deleteOut]);

  return <div className="relative min-w-0 overflow-clip rounded-[32px]">
    <div ref={actionsRef} className="absolute inset-y-0 right-0 flex flex-row-reverse items-stretch overflow-hidden"
      style={{ width: travel, padding: travel > 0 ? "6px 6px 6px 0" : 0, transition: settle }} aria-hidden={!clearOut}>
      <button ref={clearRef} type="button" tabIndex={clearOut ? 0 : -1} aria-label={`Clear ${label}`} onClick={onClear}
        className={`tap flex shrink-0 items-center justify-center overflow-hidden whitespace-nowrap rounded-[24px] text-caption ${styles.pill}`}
        style={{
          width: Math.max(0, Math.min(travel, CLEAR_AT) - 6), minWidth: 0, transition: settle,
          background: mix("rgb(var(--primary-rgb))", 18 + 82 * strength.clear),
          color: `color-mix(in srgb, var(--color-on-primary) ${Math.round(strength.clear * 100)}%, rgb(var(--primary-rgb)))`,
        }}>
        <span aria-hidden="true" className={styles.labels}><span className={`${styles.label} ${styles.clearLabel}`}>Clear</span></span>
      </button>
      <button type="button" tabIndex={deleteOut ? 0 : -1} aria-hidden={clearOut && !deleteOut ? true : undefined}
        aria-label={`Delete ${label}`} onClick={onDelete}
        className={`tap flex min-w-0 flex-1 flex-col items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-[24px] text-caption ${styles.pill}`}
        style={{
          ...(travel > CLEAR_AT + 6 ? { marginRight: 6 } : { flex: "0 0 0px", minWidth: 0, opacity: 0 }),
          background: mix("var(--color-alert)", 18 + 82 * strength.del),
          color: `color-mix(in srgb, var(--color-on-primary) ${Math.round(strength.del * 100)}%, var(--color-alert))`,
        }}>
        <Trash2 size={18} strokeWidth={1.8} aria-hidden="true" />
        <span aria-hidden="true" className={styles.labels}>
          {armed ? <><span className={`${styles.label} ${styles.releaseLong}`}>Release to delete</span><span className={`${styles.label} ${styles.releaseShort}`}>Delete</span></>
            : <span className={`${styles.label} ${styles.deleteLabel}`}>Delete</span>}
        </span>
      </button>
    </div>
    {children}
    {onToggle && <button ref={moreRef} type="button" aria-expanded={clearOut} aria-label={`More for ${label}`}
      onClick={() => { focusClear.current = !deleteOut; onToggle(); }}
      className="tap sr-only focus-visible:not-sr-only focus-visible:!absolute focus-visible:!left-3 focus-visible:!top-3 focus-visible:!z-20 focus-visible:!rounded-full focus-visible:!bg-primary focus-visible:!px-4 focus-visible:!py-2 focus-visible:!text-caption focus-visible:!text-on-primary">More</button>}
  </div>;
}
