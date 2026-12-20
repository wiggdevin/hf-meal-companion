"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { ArrowUp, Mic, Square } from "lucide-react";
import Button, { type ButtonStatus } from "@/components/ui/Button";
import { INSTANT, PRESS, lensVar, sheen, sheenOff } from "@/components/dock/dock-motion";
import { AskSkin, ASK_INPUT_CLASS } from "@/components/dock/AskShell";
import { SPRINGS } from "@/lib/design/motion";
import { ASSISTANT_NAME } from "@/lib/brand";
import styles from "@/components/TabBar.module.css";
import dockStyles from "./OnboardingDock.module.css";

export type OnboardingDockMode = "mic" | "chips" | "game" | "confirm";
type DockChip = { key: string; label: string; emphasis?: "default" | "largest" };
type Props = {
  mode: OnboardingDockMode; reduce: boolean; value?: string; onChange?: (value: string) => void; onSubmit?: (value: string) => void;
  micLabel?: string; onMicTap?: () => void; listening?: boolean; micActive?: boolean; micBusy?: boolean;
  micSeconds?: number | null; micDisabled?: boolean; placeholder?: string; inputLabel?: string; voiceOnly?: boolean;
  chips?: DockChip[]; onPick?: (key: string) => void; escapeLabel?: string; onEscape?: () => void;
  confirmLabel?: string; onConfirm?: () => void; confirmStatus?: ButtonStatus;
};

const CONTAINER_EASE = [0.23, 1, 0.32, 1] as const;
export const CONTAINER_ENTER = { duration: 0.24, ease: CONTAINER_EASE };
export const CONTAINER_EXIT = { duration: 0.16, ease: CONTAINER_EASE };
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function MicButton({ label, props, reduce }: { label: string; props: Props; reduce: boolean }) {
  const mode = props.micBusy ? "busy" : props.micActive ? "stop" : "record";
  return <motion.button type="button" data-mic-mode={mode}
    aria-label={mode === "stop" ? "Stop dictation" : mode === "busy" ? "Writing down what you said" : label}
    aria-pressed={mode === "busy" ? undefined : mode === "stop"} aria-disabled={mode === "busy" ? true : undefined}
    disabled={mode === "record" && props.micDisabled} onClick={() => { if (mode !== "busy") props.onMicTap?.(); }}
    className={`${mode === "stop" ? `${dockStyles.micLive} coach-recording-button` : styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40`}
    whileTap={reduce ? undefined : { scale: 0.92 }} transition={reduce ? INSTANT : PRESS}>
    {mode === "busy" ? <span aria-hidden="true">…</span>
      : mode === "stop" ? (typeof props.micSeconds === "number"
        ? <span className="text-caption font-normal tabular-nums" aria-hidden="true">{props.micSeconds}</span>
        : <Square size={16} strokeWidth={0} fill="currentColor" aria-hidden="true" />)
      : <Mic size={20} strokeWidth={1.8} aria-hidden="true" />}
  </motion.button>;
}

function modeContent(mode: OnboardingDockMode, props: Props, reduce: boolean): ReactNode {
  if (mode === "mic") {
    const value = props.value ?? ""; const micLabel = props.micLabel ?? "Record";
    const tellLabel = props.inputLabel ?? `Tell ${ASSISTANT_NAME}`; const canSend = value.trim().length > 0 && !props.listening;
    if (props.voiceOnly && props.onMicTap && value === "") {
      return <div className="flex h-16 w-full items-center justify-center gap-3 px-4" data-voice-only="true">
        <span className="text-caption text-muted" aria-hidden="true">{props.placeholder}</span>
        <MicButton label={micLabel} props={props} reduce={reduce} />
      </div>;
    }
    const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (canSend) props.onSubmit?.(value); };
    const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (canSend) props.onSubmit?.(value); }
    };
    return <form aria-label={tellLabel} onSubmit={submit} className="flex h-16 w-full items-center gap-1 pl-4 pr-2.5">
      <textarea rows={1} maxLength={2000} autoComplete="off" enterKeyHint="send" aria-label={tellLabel}
        readOnly={props.listening} placeholder={props.placeholder} value={value} onChange={(e) => props.onChange?.(e.target.value)}
        onKeyDown={keyDown} className={`${ASK_INPUT_CLASS} text-charcoal placeholder:text-muted`} />
      {props.onMicTap && <MicButton label={micLabel} props={props} reduce={reduce} />}
      {(!props.onMicTap || canSend) && <Button type="submit" variant="primary" shape="circle" size="md" aria-label="Send"
        disabled={!canSend} className="size-11 shrink-0"><ArrowUp size={20} strokeWidth={2} aria-hidden="true" /></Button>}
    </form>;
  }
  if (mode === "chips") {
    return <div role="group" aria-label="Choose one" className="flex w-full flex-wrap items-center justify-center gap-2 p-3">
      {(props.chips ?? []).map((chip, i) => {
        const delayed = { ...CONTAINER_ENTER, delay: Math.min(i, 5) * 0.03 };
        return chip.emphasis === "largest"
          ? <motion.div key={chip.key} className="min-h-12 basis-full" initial={reduce ? false : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }} transition={reduce ? INSTANT : delayed}>
              <Button variant="primary" size="md" block onClick={() => props.onPick?.(chip.key)}>{chip.label}</Button>
            </motion.div>
          : <motion.button key={chip.key} type="button" onClick={() => props.onPick?.(chip.key)}
              className={`${dockStyles.chipSurface} tap min-h-11 rounded-full border px-4 text-body font-medium text-charcoal`}
              initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
              transition={reduce ? INSTANT : delayed} whileTap={reduce ? undefined : { scale: 0.94 }}>{chip.label}</motion.button>;
      })}
    </div>;
  }
  if (mode === "game") {
    return <div className="flex h-16 w-full items-center justify-center px-3">
      <motion.button type="button" onClick={props.onEscape}
        className={`${dockStyles.chipSurface} tap min-h-11 rounded-full border px-4 text-body font-medium text-charcoal`}
        whileTap={reduce ? undefined : { scale: 0.94 }} transition={reduce ? INSTANT : PRESS}>{props.escapeLabel ?? "Pick for me"}</motion.button>
    </div>;
  }
  return <div className="flex h-16 w-full items-center justify-center px-3">
    <Button variant="primary" size="lg" block status={props.confirmStatus} onClick={props.onConfirm}
      data-feedback-state={props.confirmStatus}>{props.confirmLabel ?? "That's me"}</Button>
  </div>;
}

function ModeLayer({ mode, props, reduce, onMeasure }: { mode: OnboardingDockMode; props: Props; reduce: boolean; onMeasure: (h: number) => void }) {
  const present = useIsPresent();
  const self = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!present || !self.current) return;
    const el = self.current;
    const report = () => onMeasure(el.offsetHeight); report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report); observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onMeasure is a stable setter
  }, [present]);
  useEffect(() => { if (!present && self.current?.contains(document.activeElement)) (document.activeElement as HTMLElement)?.blur(); }, [present]);
  return <motion.div ref={self} inert={!present} aria-hidden={present ? undefined : true} data-dock-live={present || undefined}
    className="absolute inset-x-0 top-0 flex w-full items-center justify-center"
    initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.97, transition: CONTAINER_EXIT }}
    transition={reduce ? INSTANT : CONTAINER_ENTER}>{modeContent(mode, props, reduce)}</motion.div>;
}

export default function OnboardingDock(props: Props) {
  const { mode, reduce } = props; const [height, setHeight] = useState(64);
  const glass = useRef<HTMLDivElement | null>(null); const hadFocus = useRef(false);
  useEffect(() => {
    const el = glass.current; if (!el) return;
    const onIn = () => { hadFocus.current = true; };
    const onOut = (e: FocusEvent) => { if (!e.relatedTarget || !el.contains(e.relatedTarget as Node)) hadFocus.current = false; };
    el.addEventListener("focusin", onIn); el.addEventListener("focusout", onOut);
    return () => { el.removeEventListener("focusin", onIn); el.removeEventListener("focusout", onOut); };
  }, []);
  useLayoutEffect(() => { if (hadFocus.current) glass.current?.querySelector<HTMLElement>(`[data-dock-live] ${FOCUSABLE}`)?.focus(); }, [mode]);
  return <motion.div data-onboarding-dock="true" data-mode={mode} data-empty={mode === "chips" && !(props.chips?.length) ? "true" : undefined}
    className={`${dockStyles.dockFrame} relative w-full`} style={lensVar("pill")} initial={false} animate={{ height: Math.max(64, height) }}
    transition={reduce ? INSTANT : SPRINGS.smooth} onPointerMove={sheen} onPointerLeave={sheenOff}>
    <div ref={glass} className={`${styles.glass} ${styles.assistant} ${dockStyles.dockGlass} matte absolute inset-0 overflow-hidden`}>
      <AskSkin reduce={reduce} />
      <AnimatePresence initial={false}>
        <ModeLayer key={mode} mode={mode} props={props} reduce={reduce} onMeasure={(m) => setHeight((c) => (c === m ? c : m))} />
      </AnimatePresence>
    </div>
  </motion.div>;
}
