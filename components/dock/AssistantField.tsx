"use client";

import CompanionFace from "@/components/dash/DashFace";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform, type MotionValue, type PanInfo } from "motion/react";
import { Camera, ChevronDown, ImagePlus, MessageCircle, Plus, Weight, X, type LucideIcon } from "lucide-react";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import CoachMic from "@/components/CoachMic";
import { useComposerInput } from "@/components/coach/use-composer-input";
import { clearCoachDockText, deliverDockText } from "@/components/coach/use-dock-submit";
import { deliverDockIntent, type DockIntent } from "@/components/coach/attachments/dock-handoff";
import { useDockComposerState } from "@/components/coach/use-dock-composer-state";
import WeighInField, { type WeightUnit } from "@/components/coach/attachments/WeighInField";
import { COACH_UNAVAILABLE_COPY, COMPOSER_OFFLINE_COPY } from "@/lib/coach/chat-state";
import { ASSISTANT_NAME } from "@/lib/brand";
import { Round, SendGlyph } from "@/components/coach/round-button";
import { BUBBLE, FADE, GROW, INSTANT, MORPH, PRESS, TRAY_OPEN, lensVar, rubber, sheen, sheenOff } from "@/components/dock/dock-motion";
import { ASK_INPUT_CLASS, AskPop, AskSkin } from "@/components/dock/AskShell";
import { spring } from "@/lib/design/motion";
import UnreadDot from "@/components/ui/UnreadDot";
import { UNREAD_SUFFIX, useHasUnread } from "@/components/coach/unread-threads";
import { loadStore } from "@/lib/store";
import { SETTINGS_CHANGED_EVENT } from "@/lib/settings-events";
import styles from "@/components/TabBar.module.css";

const INPUT_PAD = 10, INPUT_LINE = 24, INPUT_MIN = INPUT_LINE + 2 * INPUT_PAD, INPUT_MAX = 4 * INPUT_LINE + 2 * INPUT_PAD;
const NARROW_FIELD = 240, FLICK_DISTANCE = 24, FLICK_SPEED = 350;

function textHeight(box: HTMLTextAreaElement): number {
  const kept = box.style.height;
  box.style.height = "0px";
  const needed = box.scrollHeight;
  box.style.height = kept;
  return Math.min(INPUT_MAX, Math.max(INPUT_MIN, needed));
}

const preferredWeightUnit = (): WeightUnit =>
  ((loadStore().settings as unknown as { weightUnit?: unknown }).weightUnit === "kg" ? "kg" : "lb");

function useDockWeightUnit() {
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(preferredWeightUnit);
  const [weightDraft, setWeightDraft] = useState("");
  const shownUnit = useRef(weightUnit);
  useEffect(() => {
    const reread = () => {
      const next = preferredWeightUnit();
      if (next !== shownUnit.current) setWeightDraft("");
      shownUnit.current = next;
      setWeightUnit(next);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, reread);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, reread);
  }, []);
  return { weightUnit, weightDraft, setWeightDraft, refreshWeightUnit: () => setWeightUnit(preferredWeightUnit()) };
}

type TileKey = "camera" | "upload" | "weigh-in" | "chat";
const TILES: { key: TileKey; label: string; name: string; icon: LucideIcon }[] = [
  { key: "camera", label: "Camera", name: "Take a photo", icon: Camera },
  { key: "upload", label: "Upload", name: "Upload a photo", icon: ImagePlus },
  { key: "weigh-in", label: "Weigh in", name: "Weigh in", icon: Weight },
  { key: "chat", label: "Chat", name: "Open chat", icon: MessageCircle },
];

function Tray({ id, tray, coachEnabled, photoEnabled, disabled, unread, live, reduce, opacity, y, bottom, onPick, onWeighIn, onChat }: {
  id: string; tray: boolean; coachEnabled: boolean; photoEnabled: boolean; disabled: boolean; unread: boolean; live: boolean; reduce: boolean;
  opacity: MotionValue<number>; y: MotionValue<number>; bottom: MotionValue<number>;
  onPick: (tile: "camera" | "upload") => void; onWeighIn: () => void; onChat: () => void;
}) {
  const tiles = TILES.filter((t) =>
    t.key === "weigh-in" || (coachEnabled && (t.key === "chat" || photoEnabled)));
  return <motion.div id={id} role="group" aria-label="Add to your question" inert={!tray} aria-hidden={tray ? undefined : true}
    className={`${styles.tray} absolute inset-x-0 top-0 grid gap-2 px-3 pt-3`}
    style={{ opacity, y, bottom, gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
    {tiles.map((tile, i) => {
      const Icon = tile.icon;
      const isChat = tile.key === "chat";
      return <motion.button key={tile.key} type="button"
        aria-label={isChat && unread ? `${tile.name}, ${UNREAD_SUFFIX}` : tile.name}
        aria-current={isChat && live ? "page" : undefined} disabled={!isChat && disabled}
        onClick={() => isChat ? onChat() : tile.key === "weigh-in" ? onWeighIn() : onPick(tile.key as "camera" | "upload")}
        className={`${styles.trayTile} tap flex min-h-11 flex-col items-center justify-center gap-1 disabled:opacity-40`}
        initial={false} animate={{ scale: tray ? 1 : 0.85 }}
        transition={reduce ? INSTANT : { ...PRESS, delay: tray ? 0.04 * i : 0 }}
        whileTap={reduce ? undefined : { scale: 0.92 }}>
        <span className="relative flex">
          <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
          {isChat && <UnreadDot show={unread} className="absolute -right-1 -top-1" />}
        </span>
        <span className="whitespace-nowrap text-caption font-medium">{tile.label}</span>
      </motion.button>;
    })}
  </motion.div>;
}

/** Dock assistant ask field: closed glass bubble, open composer with attach tray and weigh-in popover. */
export default function AssistantField({ open, width, split, onCoach, reduce, onOpen, onClose, dock,
  chatOpen = false, onOpenChat, onCloseChat, onDraft }: {
  open: boolean; width: number; split: number; onCoach: boolean; reduce: boolean;
  onOpen: () => void; onClose: () => void; dock: RefObject<HTMLElement | null>;
  chatOpen?: boolean; onOpenChat?: (own?: boolean) => void; onCloseChat?: () => void; onDraft?: (begun: boolean) => void;
}) {
  const capabilities = useCapabilities();
  const trayId = useId();
  const unread = useHasUnread();
  const askName = unread ? `Ask ${ASSISTANT_NAME}, ${UNREAD_SUFFIX}` : `Ask ${ASSISTANT_NAME}`;
  const live = onCoach || chatOpen;
  const dockState = useDockComposerState(live);
  const { weightUnit, weightDraft, setWeightDraft, refreshWeightUnit } = useDockWeightUnit();
  const [coachOff, setCoachOff] = useState(false);

  function submitText(text: string, own = false): boolean {
    if (!capabilities.coach) { setCoachOff(true); return false; }
    const taken = deliverDockText(text);
    if (!live) onOpenChat?.(own);
    return taken;
  }

  const wasLive = useRef(live);
  useEffect(() => { if (wasLive.current && !live) clearCoachDockText(); wasLive.current = live; }, [live]);
  const { input, draft, editing, caretAtEnd, listening, reviewNeeded, micNotice, readBox, send, textEvents, micEvents } =
    useComposerInput(dockState.disabled, (text) => submitText(text));
  const notice = micNotice ?? (coachOff ? COACH_UNAVAILABLE_COPY : null);
  const hasText = draft.trim().length > 0;
  useEffect(() => { onDraft?.(hasText); }, [hasText, onDraft]);
  const canSend = editing && caretAtEnd && hasText && !listening && !reviewNeeded;
  const narrow = width > 0 && width < NARROW_FIELD;
  const showClear = open && hasText && !listening && !canSend;
  const showMic = !(narrow && canSend);

  const [trayFor, setTrayFor] = useState(false);
  const [weighing, setWeighing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) { setTrayFor(false); setWeighing(false); setCoachOff(false); }
  }
  const tray = open && trayFor, weighVisible = open && weighing;

  const [inputHeight, setInputHeight] = useState(INPUT_MIN);
  useLayoutEffect(() => { if (input.current) setInputHeight(textHeight(input.current)); }, [draft, width, open, input, showClear, showMic, canSend]);
  const textGrow = open ? inputHeight - INPUT_MIN : 0;
  const base = useMotionValue(BUBBLE), pull = useMotionValue(0), grow = useMotionValue(textGrow);
  const trayHeight = useTransform(() => base.get() + pull.get());
  const height = useTransform(() => trayHeight.get() + grow.get());
  const trayBottom = useTransform(grow, (v) => BUBBLE + v);
  const trayReveal = useTransform(trayHeight, [BUBBLE + 20, TRAY_OPEN], [0, 1]);
  const trayRise = useTransform(trayReveal, [0, 1], [12, 0]);
  useEffect(() => {
    const target = tray ? TRAY_OPEN : BUBBLE;
    if (reduce) { base.jump(target); return; }
    const run = animate(base, target, GROW);
    return () => run.stop();
  }, [tray, reduce, base]);
  useEffect(() => {
    if (reduce) { grow.jump(textGrow); return; }
    const run = animate(grow, textGrow, GROW);
    return () => run.stop();
  }, [textGrow, reduce, grow]);

  const wasDisabled = useRef(dockState.disabled);
  useEffect(() => {
    const was = wasDisabled.current;
    wasDisabled.current = dockState.disabled;
    if (chatOpen && was && !dockState.disabled && (!document.activeElement || document.activeElement === document.body)) {
      input.current?.focus({ preventScroll: true });
    }
  }, [chatOpen, dockState.disabled, input]);

  const camera = useRef<HTMLInputElement>(null), library = useRef<HTMLInputElement>(null), attach = useRef<HTMLButtonElement>(null);
  const closeWeighIn = () => { setWeighing(false); attach.current?.focus({ preventScroll: true }); };
  const deliver = (intent: DockIntent) => { setTrayFor(false); deliverDockIntent(intent); if (!live) onOpenChat?.(); };
  const picked = (files: FileList | null) => { if (files?.[0]) deliver({ kind: "photo", file: files[0] }); };
  function chat() {
    setTrayFor(false);
    const text = readBox().trim();
    if (text) { send(text); return; }
    if (!live) onOpenChat?.();
    input.current?.focus({ preventScroll: true });
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Escape") { textEvents.onKeyDown(event); return; }
    event.preventDefault();
    if (tray) setTrayFor(false);
    else if (weighing) setWeighing(false);
    else if (event.currentTarget.value) { event.currentTarget.value = ""; textEvents.onChange(event); }
    else if (chatOpen) onCloseChat?.();
    else { event.currentTarget.blur(); if (!onCoach) onClose(); }
  }
  function blurred(event: FocusEvent<HTMLElement>) {
    if (live || readBox().trim()) return;
    const next = event.relatedTarget as Node | null;
    if ((next && dock.current?.contains(next)) || (document.activeElement && dock.current?.contains(document.activeElement))) return;
    onClose();
  }
  const touchPan = useRef(false);
  const panStart = (e: PointerEvent) => { touchPan.current = e.pointerType !== "mouse"; };
  const panMove = (_: PointerEvent, info: PanInfo) => {
    if (touchPan.current && !reduce) pull.set(rubber(-info.offset.y, tray ? 36 : 64));
  };
  const panEnd = (_: PointerEvent, info: PanInfo) => {
    if (!touchPan.current) return;
    if (!tray && (info.offset.y < -FLICK_DISTANCE || info.velocity.y < -FLICK_SPEED)) setTrayFor(true);
    else if (tray && (info.offset.y > FLICK_DISTANCE || info.velocity.y > FLICK_SPEED)) setTrayFor(false);
    animate(pull, 0, reduce ? INSTANT : { ...GROW, velocity: -info.velocity.y });
  };

  const leading = !open ? "chat" : tray ? "hide" : "plus";
  const Leading = leading === "hide" ? ChevronDown : Plus;
  return <motion.div data-dock-assistant="true" data-open={open ? "true" : undefined} data-tray={tray ? "true" : undefined}
    data-current={onCoach ? "true" : undefined} className="relative shrink-0" style={{ height, flexBasis: BUBBLE, minWidth: 0 }}
    initial={false} animate={{ flexGrow: open ? 1 : 0 }} transition={reduce ? INSTANT : MORPH}
    whileTap={reduce || open ? undefined : { scale: 0.92 }}
    onPanStart={open ? panStart : undefined} onPan={open ? panMove : undefined} onPanEnd={open ? panEnd : undefined}
    onPointerMove={sheen} onPointerLeave={sheenOff}>
    <div data-open={open ? "true" : undefined} data-current={onCoach ? "true" : undefined}
      className={`${styles.glass} ${styles.assistant} absolute inset-0 overflow-hidden`}
      style={{ ...lensVar(open ? "pill" : "round"), borderRadius: 32 }}>
      <AskSkin open={open} reduce={reduce} />
      {([["camera", camera, "environment"], ["library", library, undefined]] as const).map(([key, ref, cap]) => (
        <input key={key} ref={ref} type="file" accept="image/*" capture={cap} className="sr-only" tabIndex={-1}
          aria-hidden="true" onChange={(e) => { picked(e.target.files); e.target.value = ""; }} />
      ))}
      <Tray id={trayId} tray={tray} coachEnabled={capabilities.coach} photoEnabled={capabilities.captureMethods.includes("photo")}
        disabled={dockState.disabled} unread={unread} live={live} reduce={reduce} opacity={trayReveal} y={trayRise} bottom={trayBottom}
        onPick={(tile) => (tile === "camera" ? camera : library).current?.click()}
        onWeighIn={() => { setTrayFor(false); refreshWeightUnit(); setWeighing(true); }} onChat={chat} />
      <motion.form role="search" aria-label={`Ask ${ASSISTANT_NAME}`} aria-current={live ? "page" : undefined}
        inert={!open} onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); if (readBox().trim()) send(readBox()); }}
        onBlur={blurred} className="absolute inset-x-0 bottom-0 flex items-end py-2.5 pl-2.5 pr-2.5" style={{ height: trayBottom }}>
        <button ref={attach} type="button" aria-label={tray ? "Hide attach options" : "Attach"} aria-expanded={tray}
          aria-controls={trayId} tabIndex={open ? 0 : -1} onClick={() => { setWeighing(false); setTrayFor((out) => !out); }}
          className={`${styles.tab} tap flex size-11 shrink-0 items-center justify-center rounded-full`}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span key={leading} className="flex" initial={reduce ? false : { opacity: 0, rotate: -90, scale: 0.6 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }} transition={reduce ? INSTANT : PRESS}
              exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, rotate: 90, scale: 0.6, transition: { duration: 0.12 } }}>
              {leading === "chat" ? <CompanionFace size={28} state={dockState.expression ?? "idle"} />
                : <Leading size={22} strokeWidth={1.6} aria-hidden="true" />}
            </motion.span>
          </AnimatePresence>
        </button>
        {open && listening && <span className="flex h-11 shrink-0 items-center"><CompanionFace size={30} state="listen" /></span>}
        <motion.div className="relative flex min-w-0 flex-1 items-end" initial={false}
          animate={open ? { opacity: 1, x: 0 } : { opacity: 0, x: -8 }}
          transition={reduce ? INSTANT : open ? { ...FADE, delay: 0.12 } : { duration: 0.1 }}>
          <textarea ref={input} rows={1} maxLength={2000} autoComplete="off" enterKeyHint="send"
            role="searchbox" aria-label={`Ask ${ASSISTANT_NAME}`} disabled={dockState.disabled} readOnly={listening}
            placeholder={dockState.offline ? COMPOSER_OFFLINE_COPY : `Ask ${ASSISTANT_NAME}`} className={ASK_INPUT_CLASS}
            style={{ height: inputHeight, paddingTop: INPUT_PAD, paddingBottom: INPUT_PAD }} {...textEvents} onKeyDown={keyDown} />
        </motion.div>
        <AskPop show={showClear} popKey="clear" label="Clear text" reduce={reduce}
          onClick={() => { micEvents.writeBox(""); input.current?.focus({ preventScroll: true }); }}>
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </AskPop>
        <AskPop show={open && canSend} popKey="send-message" label="Send message" composerAction
          disabled={dockState.disabled} onClick={() => send(readBox())} reduce={reduce}><Round><SendGlyph /></Round></AskPop>
        {showMic && <motion.div className={`${styles.micButton} flex size-11 shrink-0 items-center justify-center`} initial={false}
          animate={open ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.6 }}
          transition={reduce ? INSTANT : open ? { ...PRESS, delay: 0.16 } : { duration: 0.1 }}>
          <CoachMic {...micEvents} disabled={dockState.disabled}
            sendFeedbackState={dockState.sendFeedbackState} sendFeedbackClassName={dockState.sendFeedbackClassName} />
        </motion.div>}
      </motion.form>
      <AnimatePresence initial={false}>
        {!open && <motion.button key="ask" type="button" onClick={onOpen} data-dock-ask="" aria-label={askName} title={askName}
          className={`${styles.tab} tap absolute inset-0 flex items-center justify-center rounded-full`}
          initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: reduce ? INSTANT : { duration: 0.08 } }}>
          <UnreadDot show={unread} className="absolute right-4 top-4" />
        </motion.button>}
      </AnimatePresence>
    </div>
    <AnimatePresence>
      {weighVisible && <motion.div key="weigh" className="absolute bottom-full right-0 z-10 mb-2"
        style={{ left: -(BUBBLE + split), transformOrigin: "50% 100%" }}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, y: 12, scale: 0.98 }}
        transition={spring("smooth", reduce)}>
        <WeighInField unit={weightUnit} disabled={dockState.disabled} value={weightDraft}
          onValueChange={setWeightDraft} onClose={closeWeighIn}
          onAsk={(text) => { setWeighing(false); submitText(text, true); }} />
      </motion.div>}
    </AnimatePresence>
    {notice && !weighVisible && <p role="status" aria-live="polite" aria-atomic="true"
      className="matte-reset pointer-events-none absolute inset-x-0 bottom-full z-10 m-0 mb-2 flex justify-center px-3">
      <span className="pill-in elev-1 px-3 py-1.5 text-center text-caption text-charcoal">{notice}</span>
    </p>}
  </motion.div>;
}
