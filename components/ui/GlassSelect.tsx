"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { fade, spring } from "@/lib/design/motion";
import styles from "./GlassSelect.module.css";

export type GlassSelectOption = { value: string; label: string; disabled?: boolean };
const GAP = 6, MARGIN = 8, MAX_HEIGHT = 320, ROW = 44, PAD = 6;

function fixedOrigin(from: HTMLElement | null) {
  for (let el = from; el && el !== document.documentElement; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (s.transform !== "none" || s.perspective !== "none" || s.filter !== "none" || (s.backdropFilter ?? "none") !== "none"
      || /paint|layout|strict|content/.test(s.contain ?? "") || /transform|perspective|filter/.test(s.willChange ?? "")
      || (s.containerType ?? "normal") !== "normal") {
      const r = el.getBoundingClientRect();
      return { x: r.left + el.clientLeft - el.scrollLeft, y: r.top + el.clientTop - el.scrollTop };
    }
  }
  return { x: 0, y: 0 };
}

function Menu({ listId, label, options, value, active, upwards, trigger, listRef, onActive, onChoose, onClose }: {
  listId: string; label: string; options: GlassSelectOption[]; value: string; active: number; upwards: boolean;
  trigger: RefObject<HTMLButtonElement | null>; listRef: RefObject<HTMLDivElement | null>;
  onActive: (i: number) => void; onChoose: (i: number) => void; onClose: () => void;
}) {
  const present = useIsPresent(), reduce = useReducedMotion();
  useLayoutEffect(() => {
    if (!present) return;
    const place = () => {
      const list = listRef.current, anchor = trigger.current;
      if (!list || !anchor) return;
      const r = anchor.getBoundingClientRect(), vw = document.documentElement.clientWidth || window.innerWidth, vh = window.innerHeight;
      if (r.height > 0 && (r.bottom <= 0 || r.top >= vh)) { onClose(); return; }
      list.style.minWidth = `${Math.min(r.width, vw - MARGIN * 2)}px`;
      list.style.maxWidth = `${vw - MARGIN * 2}px`;
      const natural = Math.min(MAX_HEIGHT, list.scrollHeight);
      const below = vh - r.bottom - GAP - MARGIN, above = r.top - GAP - MARGIN, up = natural > below && above > below;
      const height = Math.min(natural, Math.max(ROW * 2 + PAD * 2, Math.min(MAX_HEIGHT, up ? above : below)));
      list.style.maxHeight = `${height}px`;
      const width = list.offsetWidth, left = Math.min(Math.max(MARGIN, r.left), Math.max(MARGIN, vw - MARGIN - width));
      const origin = fixedOrigin(list.parentElement);
      list.style.left = `${left - origin.x}px`;
      list.style.top = `${(up ? r.top - GAP - height : r.bottom + GAP) - origin.y}px`;
      list.style.transformOrigin = `${Math.round(r.left + Math.min(r.width, width) / 2 - left)}px ${up ? "100%" : "0%"}`;
      list.style.visibility = "visible";
    };
    place();
    let frame = 0;
    const schedule = (e?: Event) => { if (e?.target !== listRef.current) { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); } };
    window.addEventListener("resize", schedule); window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => schedule());
    observer?.observe(document.body); if (trigger.current) observer?.observe(trigger.current);
    return () => {
      observer?.disconnect(); cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule); window.removeEventListener("scroll", schedule, true);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, [present, listRef, trigger, onClose]);
  useLayoutEffect(() => {
    const list = listRef.current, row = list?.children[active] as HTMLElement | undefined;
    if (!list || !row || !present) return;
    const top = row.offsetTop - PAD, bottom = row.offsetTop + row.offsetHeight + PAD;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [active, listRef, present]);
  return <motion.div ref={listRef} id={listId} role="listbox" aria-label={label} inert={!present} aria-hidden={present ? undefined : true}
    className={`${styles.list} matte-reset`} initial={reduce ? false : { opacity: 0, scale: 0.96, y: upwards ? 6 : -6 }}
    animate={{ opacity: 1, scale: 1, y: 0, transition: spring("snappy", reduce) }} exit={{ opacity: 0, transition: fade("quick", reduce) }}>
    {options.map((opt, i) => {
      const chosen = opt.value === value;
      return <button key={`${opt.value}-${i}`} type="button" id={`${listId}-${i}`} role="option" aria-selected={chosen}
        disabled={opt.disabled} tabIndex={-1} onMouseDown={(e) => e.preventDefault()}
        onPointerEnter={() => { if (!opt.disabled) onActive(i); }} onClick={() => onChoose(i)}
        className={`${styles.option} ${i === active ? styles.active : ""}`}>
        <span className={styles.mark}>{chosen && <svg className={styles.check} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
          <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
        <span className={styles.label}>{opt.label}</span>
      </button>;
    })}
  </motion.div>;
}

export default function GlassSelect({ value, onChange, options, id, name, disabled = false, className = "", style,
  "aria-label": ariaLabel, "aria-describedby": describedBy }: {
  value: string; onChange: (value: string) => void; options: GlassSelectOption[]; id?: string; name?: string;
  disabled?: boolean; className?: string; style?: CSSProperties; "aria-label": string; "aria-describedby"?: string;
}) {
  const generatedId = useId().replace(/:/g, ""), listId = `${id ?? generatedId}-choices`;
  const trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [active, setActive] = useState(0), [upwards, setUpwards] = useState(false);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  const enabled = options.map((o, i) => (!o.disabled ? i : -1)).filter((i) => i >= 0);
  const selected = options.findIndex((o) => o.value === value), close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node; if (!trigger.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    // On the button itself: a sheet listens on its own element, which hears Escape before React's handlers do.
    const button = trigger.current, onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    };
    document.addEventListener("pointerdown", onDown); button?.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("pointerdown", onDown); button?.removeEventListener("keydown", onEscape); };
  }, [open]);
  const openMenu = (from: HTMLElement) => {
    setActive(selected >= 0 && !options[selected].disabled ? selected : enabled[0] ?? 0);
    setPortalRoot(from.closest<HTMLElement>('[role="dialog"]') ?? document.body);
    const r = from.getBoundingClientRect(), below = window.innerHeight - r.bottom - GAP - MARGIN;
    setUpwards(Math.min(MAX_HEIGHT, options.length * ROW + PAD * 2) > below && r.top - GAP - MARGIN > below); setOpen(true);
  };
  const choose = (i: number) => {
    const opt = options[i]; if (!opt || opt.disabled) return;
    onChange(opt.value); setOpen(false); trigger.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || !enabled.length) return;
    if (e.key === "Tab") { setOpen(false); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (open) choose(active); else openMenu(e.currentTarget); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault(); if (!open) { openMenu(e.currentTarget); return; }
    const cur = Math.max(0, enabled.indexOf(active));
    setActive(enabled[e.key === "Home" ? 0 : e.key === "End" ? enabled.length - 1
      : (cur + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length]);
  };
  return <>
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    <button ref={trigger} id={id} type="button" role="combobox" aria-label={ariaLabel} aria-describedby={describedBy}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-activedescendant={open ? `${listId}-${active}` : undefined} disabled={disabled} onKeyDown={onKeyDown}
      onClick={(e) => (open ? setOpen(false) : openMenu(e.currentTarget))} className={`${styles.trigger} ${className}`} style={style}>
      <span className={styles.value}>{options[selected]?.label ?? "Choose"}</span>
      <svg className={styles.chevron} width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
        <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {portalRoot && createPortal(<AnimatePresence>
      {open && <Menu key="menu" listId={listId} label={ariaLabel} options={options} value={value} active={active}
        upwards={upwards} trigger={trigger} listRef={list} onActive={setActive} onChoose={choose} onClose={close} />}
    </AnimatePresence>, portalRoot)}
  </>;
}
