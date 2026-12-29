"use client";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode,
  type RefObject } from "react";
import { createPortal } from "react-dom";
import "@/app/jados-train.css";
import { Icon } from "@/components/jados/Kit";
import { dismissSheet, pullSheet, restoreDialogFocus, tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { loadStore } from "@/lib/store";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { readTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { movementMedia } from "@/lib/training/movement-clips";
import { movementArtSrc } from "@/lib/training/movement-guide";
import { WEEKDAY_LABELS, WEEKDAY_SHORT, type ProgramDoc } from "@/lib/training/program-builder";
import { commitProgram, undoProgramCommit, type ProgramUndoReceipt } from "@/lib/training/program-client";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";
import { focusAfter } from "./place";

export const H3_CLS = "m-0 text-body font-semibold text-charcoal outline-none";
export const LIST_CLS = "m-0 flex list-none flex-col divide-y divide-hairline p-0";
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const equipLabel = (eq: Equipment) => (eq === "dumbbells" ? "Dumbbells" : "Bodyweight");
export const preferredDistance = (h: AccountHandle): DistanceUnit =>
  readTrainingPrefs(h).distanceUnit ?? (loadStore().settings.weightUnit === "kg" ? "km" : "mi");
export const AccountGate = ({ h, children }: { h: AccountHandle; children: ReactNode }) =>
  useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true) ? <Fragment key={`${h.userId}:${h.epoch}`}>{children}</Fragment> : null;
export const StatusLine = ({ text, quiet = false }: { text: string; quiet?: boolean }) =>
  <p role="status" className={quiet || !text ? "sr-only" : "m-0 text-caption text-muted"}>{text}</p>;
export const AlertLine = ({ text }: { text: string }) => <p role="alert" className="m-0 text-caption text-alert">{text}</p>;
export const Aside = ({ children }: { children: ReactNode }) => <p className="m-0 text-caption text-muted">{children}</p>;
export const BtnRow = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2">{children}</div>;
export const Stack = ({ gap = 3, children }: { gap?: 1 | 2 | 3 | 4; children: ReactNode }) =>
  <div className={`flex flex-col gap-${gap}`}>{children}</div>;
export const Figure = ({ label, value }: { label: string; value: string }) =>
  <div className="flex min-w-0 items-baseline justify-between gap-3 py-2">
    <dt className="text-caption text-muted">{label}</dt><dd className="m-0 break-words text-right text-body text-charcoal">{value}</dd></div>;
export const StatCell = ({ label, value, valueClass = "numeral m-0 text-body text-charcoal" }: {
  label: string; value: ReactNode; valueClass?: string;
}) => <div className="flex flex-col gap-0.5"><dt className="text-tiny text-muted">{label}</dt><dd className={valueClass}>{value}</dd></div>;
export const RowText = ({ title, meta, basis = "basis-40" }: { title: string; meta: string; basis?: string }) =>
  <div className={`flex min-w-0 flex-1 ${basis} flex-col gap-0.5`}>
    <span className="break-words text-body font-semibold text-charcoal">{title}</span>
    <span className="break-words text-caption text-muted">{meta}</span></div>;
/** A movement's photo where we have filmed it, else the line drawing. */
export function MovementArt({ exercise, size = "md", decorative = false, className = "" }: {
  exercise: string; size?: "sm" | "md" | "lg" | "stage"; decorative?: boolean; className?: string;
}) {
  const media = movementMedia(exercise);
  const label = `${exercise} movement illustration`;
  // eslint-disable-next-line @next/next/no-img-element -- small local photos, already sized
  if (media) return <img src={size === "stage" ? media.poster : media.thumb} alt={decorative ? "" : label} loading="lazy" decoding="async"
    className={`train-photo train-art-${size} ${className}`.trim()} />;
  return <span className={`art-mask train-art-${size} ${className}`.trim()}
    style={{ "--art": `url("${movementArtSrc(exercise)}")` } as CSSProperties}
    role={decorative ? undefined : "img"} aria-label={decorative ? undefined : label} aria-hidden={decorative ? true : undefined} />;
}
export const TimerRing = ({ progress, children }: { progress: number; children: ReactNode }) =>
  <div className="timer-ring" style={{ "--p": progress } as CSSProperties}>
    <svg viewBox="0 0 104 104" aria-hidden="true"><circle className="timer-ring-track" cx="52" cy="52" r={46} />
      <circle className="timer-ring-progress" cx="52" cy="52" r={46} /></svg>
    <div className="timer-ring-readout">{children}</div></div>;
export const TraceSvg = ({ paths, width, height, label, className = "" }: {
  paths: readonly string[]; width: number; height: number; label: string; className?: string;
}) => <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}
  className={`block h-auto w-full text-charcoal ${className}`.trim()} fill="none">
  {paths.map((d, i) => <path key={i} data-segment={i} d={d} fill="none" stroke="currentColor"
    strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />)}</svg>;
export const CuesList = ({ cues, className = "gap-1" }: { cues: readonly string[]; className?: string }) =>
  <ol className={`m-0 flex list-decimal flex-col pl-5 text-caption text-charcoal ${className}`}>
    {cues.map((c) => <li key={c}>{c}</li>)}</ol>;
export const OptionPills = <T extends string | number>({ label, options, value, onChange }: {
  label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) => <div className="train-pill-group" role="group" aria-label={label}>{options.map((o) => (
  <button key={String(o.value)} type="button" className="train-day-chip min-h-11"
    aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>))}</div>;
export const WeekdayStrip = ({ label, activeWord, weekdays, onToggle }: {
  label: string; activeWord: string; weekdays: readonly number[]; onToggle: (wd: number) => void;
}) => <div className="train-week-strip" role="group" aria-label={label}>{WEEKDAY_LABELS.map((letter, i) => {
  const active = weekdays.includes(i);
  return <button key={i} type="button" className="train-weekday-pill min-h-11"
    aria-label={`${WEEKDAY_SHORT[i]} ${active ? activeWord : "rest day"}`}
    aria-pressed={active} onClick={() => onToggle(i)}>{letter}</button>;
})}</div>;
export function SheetDialog({ title, titleId, onClose, dataVariant, children }: {
  title: string; titleId?: string; onClose?: () => void; dataVariant?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null); const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const d = ref.current; const from = document.activeElement;
    // `open` in the markup would make this a plain block in the page: no backdrop, no Escape, no focus trap.
    if (d && !d.open) try { d.showModal(); } catch { d.open = true; /* jsdom */ }
    heading.current?.focus({ preventScroll: true }); // What opened, not its close button.
    return () => restoreDialogFocus(ref, from instanceof HTMLElement ? from : null);
  }, []);
  return createPortal(<dialog ref={ref} className="pass-sheet train-dialog" aria-modal="true" aria-labelledby={titleId}
    onClose={onClose} onClick={(e) => { if (e.target === ref.current) dismissSheet(ref.current); }}>
    <div className="sheet sheet-surface train-sheet" data-program-builder-variant={dataVariant}>
      <div className="train-sheet-title" data-pull-handle="" onPointerDown={pullSheet}><h2 ref={heading} tabIndex={-1} id={titleId} className="m-0 text-title font-semibold text-charcoal outline-none">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => dismissSheet(ref.current)}><Icon name="x" /></button></div>
      {children}</div></dialog>, document.body);
}
export const ProgramResult = ({ doc, body, primaryLabel, onPrimary, onUndo, doneAction }: {
  doc: ProgramDoc; body: string; primaryLabel?: string; onPrimary?: () => void; onUndo: () => void; doneAction?: ReactNode;
}) => <Stack>
  <p role="status" className="train-success-overline m-0">{`✓ Weekly program · ${doc.schedule.count} days × ${doc.weeks} weeks`}</p>
  <p className="m-0 text-body text-charcoal">{body}</p>
  <BtnRow>{primaryLabel && onPrimary && <Button variant="primary" size="lg" onClick={onPrimary}>{primaryLabel}</Button>}
    <Button variant="secondary" onClick={onUndo}>Undo change</Button>{doneAction}</BtnRow></Stack>;
/** `undid`: everything, the week but not a replaced routine, or nothing. `again`: nothing was touched, so another tap may work. */
export type ProgramUndo = () => Promise<{ undid: "all" | "part" | "none"; message: string; again?: true }>;
const heldWeek = (h: AccountHandle) => JSON.stringify([readAccountItem(h, SCHEDULE_KEY), readAccountItem(h, PROGRAM_DOC_KEY)]);
/** Undo for one commit: only for the account that made it, and only while the week still holds what it wrote. */
function undoLater(h: AccountHandle, receipt: ProgramUndoReceipt): ProgramUndo {
  const written = heldWeek(h); let run: ReturnType<ProgramUndo> | null = null;
  const undo: ProgramUndo = async () => {
    const live = isCurrent(h) && !isAccountClosing();
    if (live && heldWeek(h) !== written) {
      return { undid: "none", message: "Your training week has changed since, so Undo left it alone." };
    }
    // It rejects only when the account goes away after the week is back and before the routines are.
    const saving = undoProgramCommit(h, receipt).catch(() => ({ ok: false,
      message: "You signed out before Undo finished, so a routine it replaced may not be back." }));
    // The week goes back at once. Read it before the routines are saved, because the person can change it meanwhile.
    const now = live ? heldWeek(h) : null, back = now === JSON.stringify([receipt.previousScheduleRaw, receipt.previousProgramRaw]);
    const { ok, message } = await saving;
    if (back) return { undid: ok ? "all" : "part", message };
    return { undid: "none", message: ok ? "Nothing was undone: this phone could not store your earlier week." : message,
      ...(now === written ? { again: true } : {}) };
  };
  // Nothing was undone: another tap may try again.
  return () => (run ??= undo().then((res) => { if (res.undid === "none") run = null; return res; }));
}
export function useProgramCommit(handleProp?: AccountHandle | null) {
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoSaved, setUndoSaved] = useState<ProgramUndo | null>(null);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [halfway, setHalfway] = useState<ProgramUndo | null>(null); // What a save that stopped halfway can take back.
  const [takingBack, setTakingBack] = useState(false); // Adding meanwhile would be reverted by it.
  const commit = async (doc: ProgramDoc, onCommitted?: (saved: ProgramDoc, undoSaved: ProgramUndo) => void) => {
    const owner = handleProp ?? currentAccountOrNull();
    if (!owner) { setError("Sign in to add a program to your week."); return false; }
    setCommitting(true); setError(null); setUndoNotice(null); tapFeedback("select");
    // Its own time marks this commit: the same program added twice on one day is two weeks to Undo.
    const res = await commitProgram(owner, { ...doc, createdAt: new Date().toISOString() }); setCommitting(false);
    if (res.state === "committed") {
      const back = undoLater(owner, res.receipt); setUndoSaved(() => back); setHalfway(null); onCommitted?.(res.doc, back); return true;
    }
    if (res.receipt) { const back = undoLater(owner, res.receipt); setHalfway(() => back); }
    setError(res.message); return false;
  };
  const undo = async (onUndone: () => void) => {
    if (!undoSaved) return;
    const { undid, message } = await undoSaved(); setUndoNotice(message);
    if (undid !== "none") { setUndoSaved(null); onUndone(); }
  };
  const busy = committing || takingBack;
  const takeBack = halfway && !busy ? { label: "Undo", onClick: () => { setTakingBack(true); void halfway().then(({ undid, message }) => {
    setUndoNotice(message); if (undid !== "none") { setHalfway(null); setError(null); }
  }).finally(() => setTakingBack(false)); } } : undefined;
  return { committing, busy, error, undoNotice, takeBack, commit, undo };
}
export function useFocusSwap(
  active: boolean, enterRef: RefObject<HTMLElement | null>, returnTarget?: RefObject<HTMLElement | null> | (() => HTMLElement | null),
  /** The view changes when an answer comes in, so someone who has moved on meanwhile is left where they are. */
  late = false,
) {
  const was = useRef(false);
  useEffect(() => {
    const go = (to: HTMLElement | null | undefined) => { if (late) focusAfter(document.body, to); else to?.focus(); };
    if (active) go(enterRef.current);
    else if (was.current) go(typeof returnTarget === "function" ? returnTarget() : returnTarget?.current);
    was.current = active;
  }, [active, enterRef, returnTarget, late]);
}
/** The button that led to another step went with it: the keyboard goes on to `to`, unless the person has moved on. */
export function useFocusOnStep(step: unknown, to: () => HTMLElement | null) {
  const shown = useRef(step);
  useEffect(() => { if (shown.current !== step) { shown.current = step; focusAfter(document.body, to()); } });
}
export function useStepFocus(step: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (moved.current) heading.current?.focus(); moved.current = false; }, [step]);
  return { heading, markMoved: () => { moved.current = true; } };
}
export function useAbortSlot(h: AccountHandle) {
  const mounted = useRef(true); const seq = useRef(0); const ctrl = useRef<AbortController | null>(null);
  const cancel = useCallback(() => { seq.current += 1; ctrl.current?.abort(); ctrl.current = null; }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; cancel(); }; }, [cancel]);
  const begin = useCallback(() => {
    ctrl.current?.abort(); const next = new AbortController(); ctrl.current = next; const id = ++seq.current;
    return { signal: next.signal, alive: () => mounted.current && isCurrent(h) && id === seq.current,
      done: () => { if (ctrl.current === next) ctrl.current = null; } };
  }, [h]);
  return { begin, cancel, isMounted: () => mounted.current };
}
