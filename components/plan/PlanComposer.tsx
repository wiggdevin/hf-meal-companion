"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "motion/react";
import { INSTANT, LEAD_EDGE, MORPH, PRESS, TRAIL_EDGE } from "@/components/dock/dock-motion";
import { DOCUMENT_ACCEPT } from "@/lib/plan/document-files";
import Button from "@/components/ui/Button";
import { CameraIcon, PaperclipIcon, PlusIcon } from "@/components/ui/icons";
import { PILL_HEIGHT, RISE, TAB_GLYPH, plateauWidth, tabBox, tabPath, tabRegionPath, type TabGeometry }
  from "@/components/plan/composer/tab-shape";
import styles from "@/components/plan/PlanComposer.module.css";

export const PLAN_HINT = "Snap your plate to log it, or a menu and I’ll pick for you.";
export const ATTACH_LABEL = "Add a photo or file";
const REDUCED_FADE = { duration: 0.2, ease: "easeOut" } as const;

type Picker = "camera" | "upload" | "document";
type ShapeIds = { fill: string; tabFill: string; rim: string; shade: string; shadeFocus: string };

const SendIcon = () => <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
  <path d="M12 19V5m-6 6 6-6 6 6" /></svg>;

function useAttachTab(boundary: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) toggleRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!boundary.current?.contains(e.target as Node | null)) close(false); };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open, boundary, close]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!open || e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); close(true);
  };
  return { open, toggleRef, toggle: () => setOpen((was) => !was), close, onKeyDown };
}

function useBoxSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const read = () => setSize((was) => (was.width === node.offsetWidth && was.height === node.offsetHeight
      ? was : { width: node.offsetWidth, height: node.offsetHeight }));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function ShapeLayers({ d, region, clip, ids }: {
  d: string | MotionValue<string>; region: string | MotionValue<string>; clip: string; ids: ShapeIds;
}) {
  return <>
    <clipPath id={clip}><motion.path d={region} /></clipPath>
    <motion.path d={d} className={styles.glow} />
    <motion.path d={d} className={styles.rim} stroke={`url(#${ids.rim})`} data-shape-rim="" />
    <motion.path d={d} fill={`url(#${ids.fill})`} filter={`url(#${ids.shade})`} data-shape-fill="" />
    <motion.path d={d} fill={`url(#${ids.tabFill})`} filter={`url(#${ids.shade})`} clipPath={`url(#${clip})`} data-shape-tab="" />
    <motion.path d={d} className={styles.focusFill} filter={`url(#${ids.shadeFocus})`} />
    <motion.path d={d} className={styles.tabFocusFill} filter={`url(#${ids.shadeFocus})`} clipPath={`url(#${clip})`} />
  </>;
}

function ComposerShape({ width, height, plateau, open, reduce }: {
  width: number; height: number; plateau: number; open: boolean; reduce: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const ids: ShapeIds = { fill: `${uid}-fill`, tabFill: `${uid}-tab-fill`, rim: `${uid}-rim`, shade: `${uid}-shade`, shadeFocus: `${uid}-shade-focus` };
  const w = useMotionValue(width), h = useMotionValue(height), top = useMotionValue(plateau);
  const rise = useMotionValue(open ? RISE : 0), spread = useMotionValue(open ? 1 : 0);
  const now = (): TabGeometry => ({ width: w.get(), height: h.get(), rise: rise.get(), spread: spread.get(), plateau: top.get() });
  const d = useTransform(() => tabPath(now())), region = useTransform(() => tabRegionPath(now()));
  useEffect(() => { w.set(width); h.set(height); top.set(plateau); }, [width, height, plateau, w, h, top]);
  useEffect(() => {
    if (reduce) { rise.jump(open ? RISE : 0); spread.jump(open ? 1 : 0); return; }
    const runs = [animate(rise, open ? RISE : 0, MORPH), animate(spread, open ? 1 : 0, open ? TRAIL_EDGE : LEAD_EDGE)];
    return () => runs.forEach((run) => run.stop());
  }, [open, reduce, rise, spread]);
  const down = { width, height, rise: 0, spread: 0, plateau }, up = { width, height, rise: RISE, spread: 1, plateau };
  return <svg aria-hidden="true" focusable="false" className={styles.shape} width={width} height={height}
    viewBox={`0 0 ${width} ${height}`} data-tab-motion={reduce ? "fade" : "morph"}>
    <defs>
      <linearGradient id={ids.fill} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={height}>
        <stop offset="0" className={styles.stopTop} /><stop offset="1" className={styles.stopBottom} />
      </linearGradient>
      <linearGradient id={ids.tabFill} gradientUnits="userSpaceOnUse" x1="0" y1={-RISE} x2="0" y2="0">
        <stop offset="0" className={styles.tabStopTop} /><stop offset="1" className={styles.tabStopBottom} />
      </linearGradient>
      <linearGradient id={ids.rim} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={width} y2="0">
        <stop offset="0" className={styles.rimOlive} /><stop offset="0.55" className={styles.rimSage} />
        <stop offset="1" className={styles.rimWheat} />
      </linearGradient>
      {[{ id: ids.shade, flood: styles.shade }, { id: ids.shadeFocus, flood: styles.shadeFocus }].map((s) =>
        <filter key={s.id} id={s.id} x="-10%" y="-60%" width="120%" height="220%" colorInterpolationFilters="sRGB">
          <feComponentTransfer in="SourceAlpha" result="outside"><feFuncA type="table" tableValues="1 0" /></feComponentTransfer>
          <feGaussianBlur in="outside" stdDeviation={1} result="soft" /><feOffset in="soft" dy={1} result="dropped" />
          <feFlood className={s.flood} result="ink" /><feComposite in="ink" in2="dropped" operator="in" result="shadow" />
          <feComposite in="shadow" in2="SourceAlpha" operator="in" result="inner" />
          <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode in="inner" /></feMerge>
        </filter>)}
    </defs>
    {reduce ? <>
      <g data-shape="flat"><ShapeLayers d={tabPath(down)} region={tabRegionPath(down)} clip={`${uid}-tab-flat`} ids={ids} /></g>
      <motion.g data-shape="raised" initial={false} animate={{ opacity: open ? 1 : 0 }} transition={REDUCED_FADE}>
        <ShapeLayers d={tabPath(up)} region={tabRegionPath(up)} clip={`${uid}-tab-raised`} ids={ids} />
      </motion.g>
    </> : <g data-shape="morph"><ShapeLayers d={d} region={region} clip={`${uid}-tab-morph`} ids={ids} /></g>}
  </svg>;
}

/** Input tier 2: component ask pill with rising attach/camera tab. */
export default function PlanComposer({ draft, onDraft, onSubmit, onPhoto, onDocument, busy, label = "Ask for a meal idea",
  placeholder = "Try “healthy tacos”", hint = PLAN_HINT, cameraFirst, upload: _upload = false, photoNotice }: {
  draft: string; onDraft: (value: string) => void; onSubmit: () => void; onPhoto: (file: File) => void;
  onDocument?: (file: File) => void; busy: boolean; label?: string; placeholder?: string; hint?: string;
  cameraFirst?: string; upload?: boolean; photoNotice?: ReactNode;
}) {
  const reduce = !!useReducedMotion(), form = useRef<HTMLFormElement>(null), tabId = useId();
  const { open, toggleRef, toggle, close, onKeyDown } = useAttachTab(form);
  const size = useBoxSize(form);
  const cameraInput = useRef<HTMLInputElement>(null), uploadInput = useRef<HTMLInputElement>(null), docInput = useRef<HTMLInputElement>(null);
  const take = (handle: (file: File) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (open) close(true);
    handle(file);
  };
  const picked = take(onPhoto);
  const openPicker = (e: MouseEvent<HTMLButtonElement>) => {
    const k = e.currentTarget.dataset.picker as Picker;
    (k === "camera" ? cameraInput : k === "upload" ? uploadInput : docInput).current?.click();
  };
  const actions: { key: Picker; label: string; icon: ReactNode }[] = [
    onDocument
      ? { key: "document", label: "Upload a meal plan or document", icon: <PaperclipIcon size={TAB_GLYPH} /> }
      : { key: "upload", label: "Upload a photo", icon: <PaperclipIcon size={TAB_GLYPH} /> },
    ...(cameraFirst ? [] : [{ key: "camera" as const, label: "Take a photo", icon: <CameraIcon size={TAB_GLYPH} /> }]),
  ];
  const box = tabBox(size.height || PILL_HEIGHT, actions.length), shaped = size.width > 0;
  const ready = !busy && draft.trim().length > 0;
  return <div className="flex min-w-0 flex-col gap-2">
    {cameraFirst && <Button variant="primary" size="lg" block disabled={busy} leading={<CameraIcon size={20} />}
      onClick={() => cameraInput.current?.click()}>{cameraFirst}</Button>}
    <form ref={form} aria-label={label} onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      className={`plan-ask ${styles.form} ${shaped ? styles.shaped : ""} mt-6 flex min-h-14 min-w-0 items-center gap-1 pl-1.5 pr-1.5`}>
      {shaped && <ComposerShape width={size.width} height={size.height} plateau={plateauWidth(actions.length)} open={open} reduce={reduce} />}
      <Button ref={toggleRef} variant="ghost" shape="circle" aria-label={ATTACH_LABEL} aria-expanded={open}
        aria-controls={tabId} disabled={busy} onClick={toggle} className="text-graphite">
        <motion.span className="flex" initial={false} animate={{ rotate: open ? 45 : 0 }} transition={reduce ? INSTANT : PRESS}>
          <PlusIcon size={20} />
        </motion.span>
      </Button>
      <div id={tabId} role="group" aria-label={ATTACH_LABEL} inert={!open} data-open={open || undefined}
        className={styles.tab} style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
        <AnimatePresence initial={false}>
          {open && actions.map((action, i) => <motion.button key={action.key} type="button"
            aria-label={action.label} disabled={busy} data-picker={action.key} onClick={openPicker} className={styles.tabButton}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0, transition: REDUCED_FADE } : { opacity: 0, scale: 0.6, y: 8, transition: { duration: 0.1 } }}
            transition={reduce ? REDUCED_FADE : { ...PRESS, delay: 0.06 + 0.04 * i }}
            whileTap={reduce ? undefined : { scale: 0.9 }}>{action.icon}</motion.button>)}
        </AnimatePresence>
      </div>
      <input aria-label={label} value={draft} maxLength={500} enterKeyHint="send" autoComplete="off"
        onChange={(e) => onDraft(e.target.value)} placeholder={placeholder}
        className="min-h-11 min-w-0 flex-1 bg-transparent pl-3 text-body-md text-charcoal outline-none placeholder:text-muted" />
      <motion.span className="flex shrink-0" initial={false} animate={{ scale: ready ? 1 : 0.86 }}
        whileTap={reduce || !ready ? undefined : { scale: 0.92 }} transition={reduce ? INSTANT : PRESS}>
        <Button type="submit" variant="primary" shape="circle" aria-label="Send" disabled={!ready}><SendIcon /></Button>
      </motion.span>
      {([
        ["camera", cameraInput, "image/*", picked, true],
        ["upload", uploadInput, "image/*", picked, !onDocument],
        ["document", docInput, DOCUMENT_ACCEPT, onDocument ? take(onDocument) : picked, Boolean(onDocument)],
      ] as const).map(([kind, ref, accept, onChange, show]) => show && (
        <input key={kind} ref={ref} type="file" accept={accept} hidden aria-hidden="true"
          tabIndex={-1} data-photo-input={kind} onChange={onChange} />
      ))}
    </form>
    <p className="m-0 px-1 text-tiny text-muted">{hint}</p>
    {photoNotice}
  </div>;
}
