"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { dayTypeChoices, dayTypeNowNote, type DayTypeChoice } from "@/lib/plan-day";
import type { DayType } from "@/lib/types";

const GUTTER = 16;
const CHECK = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="var(--color-primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>;
const ITEM = "tap flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-fog focus-visible:bg-fog focus-visible:outline-none disabled:opacity-60";

export function menuShift(anchorRight: number, width: number, viewportWidth: number, gutter = GUTTER): number {
  let shift = anchorRight - width < gutter ? gutter - (anchorRight - width) : 0;
  if (anchorRight + shift > viewportWidth - gutter) shift = viewportWidth - gutter - anchorRight;
  return Math.round(shift);
}

export default function DayTypeMenu({ id, anchor, date, dayType, locked, saving, error, onChoose, onClose, quickMeals, onQuickMeals, advice }: {
  id?: string; anchor?: React.RefObject<HTMLElement | null>; date: string; dayType: DayType; locked: boolean;
  saving: boolean; error?: string | null; onChoose: (choice: DayTypeChoice) => void; onClose: () => void;
  advice?: string; quickMeals?: boolean; onQuickMeals?: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null), [shift, setShift] = useState(0);
  const choices = dayTypeChoices(dayType, date, locked);

  useLayoutEffect(() => {
    const el = menu.current; if (!el) return;
    const place = () => el.offsetParent instanceof HTMLElement && setShift(menuShift(el.offsetParent.getBoundingClientRect().right, el.offsetWidth, document.documentElement.clientWidth || window.innerWidth));
    place(); window.addEventListener("resize", place); return () => window.removeEventListener("resize", place);
  }, []);
  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => { const root = anchor?.current ?? menu.current; if (root && e.target instanceof Node && !root.contains(e.target)) onClose(); };
    document.addEventListener("keydown", onKey); document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [anchor, onClose]);

  const row = (key: string, role: "menuitemradio" | "menuitemcheckbox", checked: boolean, label: string, note: string, onClick: () => void) => (
    <button key={key} type="button" role={role} aria-checked={checked} disabled={saving} onClick={onClick} className={ITEM}>
      <span className="min-w-0"><span className="block text-body-sm text-charcoal">{label}</span><span className="block text-tiny text-muted">{note}</span></span>
      {checked && CHECK}
    </button>
  );
  return (
    <motion.div ref={menu} id={id} role="menu" aria-label="Day type" aria-busy={saving ? true : undefined}
      initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
      transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }} style={{ right: -shift }}
      className="menu-glass absolute top-[calc(100%+8px)] z-40 flex w-64 origin-top-right flex-col p-1.5">
      {error && <p role="alert" className="px-3 py-2 text-tiny text-alert">{error}</p>}
      {advice && <p className="px-3 py-2 text-caption text-graphite">{advice}</p>}
      {choices.map((c) => row(c.id, "menuitemradio", c.current, c.label, c.note, () => onChoose(c)))}
      {onQuickMeals && <><div aria-hidden="true" className="mx-3 my-1 h-px bg-hairline" />{row("quick", "menuitemcheckbox", quickMeals ?? false, "Quick meals", "Suggests meals ready in about 15 minutes", onQuickMeals)}</>}
      <p className="px-3 pb-1 pt-1.5 text-tiny text-muted">Now: {dayTypeNowNote(dayType, locked)}</p>
    </motion.div>
  );
}
