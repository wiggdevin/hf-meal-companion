"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { usePresence, useReducedMotion } from "motion/react";
import { Camera, ImagePlus, Plus, Weight, X, type LucideIcon } from "lucide-react";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import CoachMic from "@/components/CoachMic";
import CompanionFace from "@/components/dash/DashFace";
import { deliverDockIntent } from "@/components/coach/attachments/dock-intent";
import WeighInField, { type WeightUnit } from "@/components/coach/attachments/WeighInField";
import { Round, SendGlyph } from "@/components/coach/round-button";
import { useComposerInput } from "@/components/coach/use-composer-input";
import { useDockComposerState } from "@/components/coach/use-dock-composer-state";
import { COACH_DOCK_RETURN_EVENT, deliverDockText } from "@/components/coach/use-dock-submit";
import { ASK_INPUT_CLASS, AskPop } from "@/components/dock/AskShell";
import type { ChatScope } from "@/components/dock/chat-scope";
import { attachedSource, attachSource, keepUnsent, unsentWords, useAttachedSource } from "@/components/dock/unsent";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import { ASSISTANT_NAME } from "@/lib/brand";
import { COACH_UNAVAILABLE_COPY, COMPOSER_OFFLINE_COPY } from "@/lib/coach/chat-state";
import { fitsOneMessage, MESSAGE_MAX, withSource } from "@/lib/coach/source";
import { SETTINGS_CHANGED_EVENT } from "@/lib/settings-events";
import { loadStore } from "@/lib/store";
import dock from "@/components/TabBar.module.css";
import styles from "./Dash.module.css";

const PAD = 10, LINE = 24, MIN = LINE + 2 * PAD, MAX = 5 * LINE + 2 * PAD;
function textHeight(box: HTMLTextAreaElement): number {
  const kept = box.style.height;
  box.style.height = "0px";
  const needed = box.scrollHeight;
  box.style.height = kept;
  return Math.min(MAX, Math.max(MIN, needed));
}
const preferredWeightUnit = (): WeightUnit =>
  ((loadStore().settings as unknown as { weightUnit?: unknown }).weightUnit === "kg" ? "kg" : "lb");
function useWeightDraft() {
  const [unit, setUnit] = useState<WeightUnit>(preferredWeightUnit), [weight, setWeight] = useState("");
  const shown = useRef(unit);
  useEffect(() => {
    const reread = () => {
      const next = preferredWeightUnit();
      if (next !== shown.current) setWeight("");
      shown.current = next; setUnit(next);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, reread);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, reread);
  }, []);
  return { unit, weight, setWeight };
}
const TILES: { key: "camera" | "upload" | "weigh"; label: string; name: string; icon: LucideIcon }[] = [
  { key: "camera", label: "Camera", name: "Take a photo", icon: Camera },
  { key: "upload", label: "Upload", name: "Upload a photo", icon: ImagePlus },
  { key: "weigh", label: "Weigh in", name: "Weigh in", icon: Weight },
];

/** The box to ask Dash in. Unsent words stay while Dash is closed (components/dock/unsent.ts), with the `scope` they were written in. */
export default function DashComposer({ scope }: { scope: ChatScope }) {
  const capabilities = useCapabilities(), reduce = useReducedMotion() ?? false, [present, gone] = usePresence();
  const trayId = useId(), weighId = useId();
  const state = useDockComposerState(true), { unit, weight, setWeight } = useWeightDraft();
  const [coachOff, setCoachOff] = useState(false), [tray, setTray] = useState(false), [weighing, setWeighing] = useState(false);
  function submitText(text: string): boolean {
    if (!capabilities.coach) { setCoachOff(true); return false; }
    return deliverDockText(text);
  }
  /** What is written here is about what Dash was opened from, and takes its text along once. */
  function ask(words: string): boolean {
    const about = attachedSource(), message = about ? withSource(words, about) : words;
    if (!fitsOneMessage(message) || !submitText(message)) return false;
    attachSource(null);
    return true;
  }
  const { input, draft, editing, caretAtEnd, listening, reviewNeeded, micNotice, readBox, send, textEvents, micEvents } =
    useComposerInput(state.disabled, ask), source = useAttachedSource();
  const hasText = draft.trim().length > 0, canSend = editing && caretAtEnd && hasText && !listening && !reviewNeeded;
  const tooLong = hasText && !fitsOneMessage(source ? withSource(draft, source) : draft.trim());
  const notice = micNotice ?? (coachOff ? COACH_UNAVAILABLE_COPY : !tooLong ? null : source ? "Shorten your question, or remove what it is about." : "Shorten your question.");

  // Closing Dash stops the microphone. What was said before that is still written down, for the next time Dash opens.
  useEffect(() => { if (!present && !listening) gone?.(); }, [present, listening, gone]);
  const { writeBox } = micEvents, taken = useRef(false);
  useEffect(() => {
    const opens = present && !taken.current, { words } = unsentWords();
    taken.current = present;
    if (opens && words) writeBox(words); else keepUnsent(draft, scope);
  }, [present, draft, scope, writeBox]);
  const latest = useRef({ readBox, writeBox });
  useEffect(() => { latest.current = { readBox, writeBox }; });
  useEffect(() => {
    if (!present) return;
    const back = (e: Event) => latest.current.writeBox([(e as CustomEvent<{ text: string }>).detail.text, latest.current.readBox()].join(" ").trim());
    window.addEventListener(COACH_DOCK_RETURN_EVENT, back);
    return () => window.removeEventListener(COACH_DOCK_RETURN_EVENT, back);
  }, [present]);

  const [height, setHeight] = useState(MIN);
  useLayoutEffect(() => { if (input.current) setHeight(textHeight(input.current)); }, [draft, input, canSend, listening]);
  const wasDisabled = useRef(state.disabled);
  useEffect(() => {
    const was = wasDisabled.current;
    wasDisabled.current = state.disabled;
    if (was && !state.disabled && (!document.activeElement || document.activeElement === document.body)) {
      input.current?.focus({ preventScroll: true });
    }
  }, [state.disabled, input]);

  const camera = useRef<HTMLInputElement>(null), library = useRef<HTMLInputElement>(null), attach = useRef<HTMLButtonElement>(null);
  const picked = (files: FileList | null) => { if (files?.[0]) { setTray(false); deliverDockIntent({ kind: "photo", file: files[0] }); } };
  const pick = (key: (typeof TILES)[number]["key"]) => {
    if (key === "weigh") { setTray(false); setWeighing(true); } else (key === "camera" ? camera : library).current?.click();
  };
  const photo = capabilities.coach && capabilities.captureMethods.includes("photo");
  // Escape closes what is open here first, wherever the focus is in it. After that it is for the screen around the box.
  function escape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || !(tray || weighing)) return;
    event.preventDefault();
    if (tray) setTray(false); else setWeighing(false);
    if (event.target !== input.current) attach.current?.focus({ preventScroll: true });
  }
  return <div className={styles.composer} data-dash-composer="" onKeyDown={escape}>
    {notice && !weighing && <p role="status" aria-live="polite" aria-atomic="true" className="m-0 px-3 pb-2 text-center text-caption text-muted">
      {notice}</p>}
    <DisclosurePanel id={weighId} open={weighing} keepMounted={false} spring="snappy" className="pb-2">
      <WeighInField unit={unit} disabled={state.disabled} value={weight} onValueChange={setWeight}
        onClose={() => { setWeighing(false); attach.current?.focus({ preventScroll: true }); }}
        onAsk={(text) => { setWeighing(false); submitText(text); }} /></DisclosurePanel>
    <DisclosurePanel id={trayId} open={tray} spring="snappy" className="pb-2">
      <div role="group" aria-label="Add to your question" className={`${styles.tray} matte flex gap-2 p-2`}>
        {TILES.filter((t) => t.key === "weigh" || photo).map(({ key, label, name, icon: Icon }) => <button key={key} type="button"
          aria-label={name} disabled={state.disabled} onClick={() => pick(key)}
          className={`${styles.tile} tap flex min-h-14 flex-col items-center justify-center gap-1 disabled:opacity-40`}>
          <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
          <span className="whitespace-nowrap text-caption font-medium">{label}</span></button>)}
      </div>
    </DisclosurePanel>
    <div className={`${styles.box} matte`}>
      {([["camera", camera, "environment"], ["library", library, undefined]] as const).map(([key, ref, capture]) =>
        <input key={key} ref={ref} type="file" accept="image/*" capture={capture} className="sr-only" tabIndex={-1}
          aria-hidden="true" onChange={(e) => { picked(e.target.files); e.target.value = ""; }} />)}
      <form role="search" aria-label={`Ask ${ASSISTANT_NAME}`} className="flex items-end p-1.5"
        onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (readBox().trim()) send(readBox()); }}>
        <button ref={attach} type="button" aria-label={tray ? "Hide attach options" : "Attach"} aria-expanded={tray} aria-controls={trayId}
          onClick={() => { setWeighing(false); setTray((out) => !out); }}
          className={`${dock.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full`}>
          <Plus size={22} strokeWidth={1.6} aria-hidden="true" className={`${styles.plus} ${tray ? styles.turned : ""}`.trim()} /></button>
        {listening && <span className="flex h-11 shrink-0 items-center"><CompanionFace size={30} state="listen" /></span>}
        <textarea ref={input} rows={1} maxLength={MESSAGE_MAX} autoComplete="off" enterKeyHint="send" role="searchbox"
          aria-label={`Ask ${ASSISTANT_NAME}`} disabled={state.disabled} readOnly={listening} className={ASK_INPUT_CLASS}
          placeholder={state.offline ? COMPOSER_OFFLINE_COPY : source ? "Ask about this" : `Ask ${ASSISTANT_NAME}`}
          style={{ height, paddingTop: PAD, paddingBottom: PAD }} {...textEvents} />
        <AskPop show={hasText && !listening && !canSend} popKey="clear" label="Clear text" reduce={reduce}
          onClick={() => { writeBox(""); input.current?.focus({ preventScroll: true }); }}>
          <X size={16} strokeWidth={1.8} aria-hidden="true" /></AskPop>
        <AskPop show={canSend} popKey="send-message" label="Send message" composerAction disabled={state.disabled}
          onClick={() => send(readBox())} reduce={reduce}><Round><SendGlyph /></Round></AskPop>
        <span className={`${dock.micButton} flex size-11 shrink-0 items-center justify-center`}>
          <CoachMic {...micEvents} open={present} disabled={state.disabled}
            sendFeedbackState={state.sendFeedbackState} sendFeedbackClassName={state.sendFeedbackClassName} /></span>
      </form>
    </div>
  </div>;
}
