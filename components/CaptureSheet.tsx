"use client";

import { useEffect, useRef, useState } from "react";
import CaptureConfirm from "@/components/CaptureConfirm";
import DictateMic, { dictationCopy, dictationStatus, MIC_UNAVAILABLE_COPY, useMicAvailable } from "@/components/DictateMic";
import type { DayProjection } from "@/components/ProjectedDayTotals";
import PhotoCapture, { type PhotoMeta } from "@/components/PhotoCapture";
import type { CaptureDetails, CaptureDetailsSpec } from "@/components/coach/editors/CaptureMealDetails";
import Sheet from "@/components/Sheet";
import VoiceCapture from "@/components/VoiceCapture";
import WorkingLine from "@/components/WorkingLine";
import Button from "@/components/ui/Button";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import { applyEdits, captureMedia, captureText, CAPTURE_LABELS, commitDraft, keptItems, slotForNow, type CaptureOutcome, type DraftEdits, type MediaMethod } from "@/lib/capture-client";
import { labelItemSeq } from "@/lib/capture/label-food";
import { captureRecipe } from "@/lib/capture/save-as-recipe";
import { uploadThumbnail } from "@/lib/capture/thumbnail";
import { atClock, clockIn, photoEatenAt, type PhotoTimes } from "@/lib/capture/shot-time";
import { saveRecipe } from "@/lib/recipes-client";
import { captureInputKey, clearDraft, draftForInput, draftSaveWarning, DUPLICATE_NO_DRAFT, saveDraft } from "@/lib/capture/drafts";
import { savedFrom, type SaveResult } from "@/lib/log/outcome";
import type { CaptureMethod } from "@/lib/capture/flags";
import type { HoldView } from "@/lib/coach/hold";
import type { ProposeResponse } from "@/lib/capture/types";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { discardRun, mark, type TimingRun, type TimingStep } from "@/lib/timing";
import type { SlotId } from "@/lib/types";
import { useOnline } from "@/lib/use-online";

export { useOnline };
export type CaptureSheetProps = {
  open: boolean; initialMode: CaptureMethod | "confirm"; initialDraft?: ProposeResponse;
  projection?: DayProjection; onClose: () => void; onLogged: (entryId: string) => void;
  onOpenSearch: () => void; at?: Date; slot?: SlotId;
};

const SUBTITLE: Record<CaptureMethod, string> = {
  text: "Tap the mic and say what you ate, or type it.", voice: "Hold the button and say what you ate.",
  label: "Photograph the nutrition panel.", photo: "One photo of the whole plate.",
};
const MUTED_STATUS = "text-tiny font-normal text-graphite";
const EMPTY_DRAFT = (method: CaptureMethod): ProposeResponse => ({ draftId: crypto.randomUUID(), method, items: [], notes: [], spend: { usedToday: 0, softCap: 0 } });

function TextCapture({ text, onChangeText, busy, onSubmit }: { text: string; onChangeText: (v: string) => void; busy: boolean; onSubmit: () => void }) {
  const micReady = useMicAvailable();
  const [dictation, setDictation] = useState<HoldView | null>(null);
  const locked = dictation?.locked ?? false;
  const line = (dictation ? dictationStatus(dictation) ?? dictationCopy(dictation.notice) : null) ?? (micReady ? null : MIC_UNAVAILABLE_COPY);
  return <>
    <div className="relative">
      <label className="flex flex-col gap-1.5">
        <span className="pl-1.5 text-tiny font-normal text-graphite">What you ate</span>
        <textarea value={text} onChange={(e) => onChangeText(e.target.value)} readOnly={locked || busy} rows={3}
          aria-label="What you ate" aria-describedby={line ? "capture-dictation-line" : undefined}
          placeholder={micReady ? "Tap the mic, or type: a turkey sandwich with cheese" : "two eggs, half an avocado, a bowl of white rice"}
          className="well tap w-full px-4 py-3 text-body font-medium text-charcoal outline-none placeholder:text-muted"
          style={{ minHeight: 96, ...(micReady ? { paddingRight: 64 } : {}) }} />
      </label>
      {micReady && <div className="absolute bottom-2 right-2"><DictateMic readBox={() => text} writeBox={onChangeText} disabled={busy} onView={setDictation} /></div>}
    </div>
    {line && <p id="capture-dictation-line" role="status" className={MUTED_STATUS}>{line}</p>}
    <Button variant="primary" size="lg" block status={busy ? "pending" : undefined} disabled={locked || !text.trim()} onClick={onSubmit}>Check it</Button>
  </>;
}

async function settledWithin(upload: Promise<string | null> | null | undefined): Promise<string | null> {
  if (!upload) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([upload, new Promise<null>((r) => { timer = setTimeout(() => r(null), 1_000); })]); }
  finally { clearTimeout(timer); }
}

function useCaptureFlow(initialMode: CaptureMethod | "confirm", initialDraft: ProposeResponse | undefined, at?: Date, slot?: SlotId) {
  const method = initialMode === "confirm" ? "text" : initialMode;
  const [draft, setDraft] = useState<ProposeResponse | null>(initialMode === "confirm" ? (initialDraft ?? EMPTY_DRAFT("text")) : null);
  const [ui, setUi] = useState<{ message: string | null; again: (() => void) | null; busy: boolean; step: TimingStep; saving: boolean }>({ message: null, again: null, busy: false, step: "propose", saving: false });
  const runRef = useRef<TimingRun | null>(null), sending = useRef(false);
  const photoRef = useRef<{ times: PhotoTimes; thumbnail: Promise<string | null> | null } | null>(null);
  const [when] = useState(() => ({
    localDate: new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(at ?? new Date()),
    at, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const slotRef = useRef<SlotId | null>(slot ?? null);
  const slotNow = () => {
    if (slotRef.current === null) {
      const now = new Date();
      slotRef.current = slotForNow(resolveDay(loadStore(), when.localDate).slots, now.getHours() * 60 + now.getMinutes());
    }
    return slotRef.current;
  };
  const setStep = (step: TimingStep) => setUi((u) => ({ ...u, step }));
  const photoTaken = (mode: MediaMethod, meta: PhotoMeta) => {
    photoRef.current = { times: meta.times, thumbnail: mode === "photo" && meta.thumbnail ? uploadThumbnail(meta.thumbnail) : null };
  };
  const photoAt = (): Date | null => {
    const times = method === "photo" ? photoRef.current?.times : undefined;
    return times ? photoEatenAt(times, { localDate: when.localDate, tz: when.tz, now: new Date() })?.at ?? null : null;
  };

  async function run(send: (again?: string) => Promise<CaptureOutcome>, inputKey: Promise<string | null>, again?: string): Promise<void> {
    if (sending.current) return;
    sending.current = true; setUi((u) => ({ ...u, busy: true, message: null, again: null }));
    try {
      const outcome = await send(again), key = await inputKey;
      if (outcome.kind === "draft") {
        mark(method, "confirm-shown", outcome.run); runRef.current = outcome.run ?? null;
        const saved = saveDraft(outcome.draft, undefined, undefined, key ?? undefined);
        setDraft(outcome.draft); setUi((u) => ({ ...u, message: draftSaveWarning(saved) }));
      } else if (outcome.kind === "duplicate" && outcome.entryId) {
        const { message, entryId } = outcome;
        setUi((u) => ({ ...u, message, again: () => void run(send, inputKey, entryId) }));
      } else if (outcome.kind === "duplicate") {
        const held = draftForInput(key);
        if (held !== null) { setDraft(held); setUi((u) => ({ ...u, message: outcome.message })); }
        else setUi((u) => ({ ...u, message: DUPLICATE_NO_DRAFT }));
      } else {
        if (outcome.kind === "empty") setDraft(EMPTY_DRAFT(method));
        setUi((u) => ({ ...u, message: outcome.message }));
      }
    } finally { sending.current = false; setUi((u) => ({ ...u, busy: false })); }
  }

  async function save(edits: DraftEdits, saveLabelAsFood: boolean, onLogged: (id: string) => void, details?: CaptureDetails): Promise<SaveResult | void> {
    if (draft === null) return;
    const entryId = crypto.randomUUID(), title = details?.title.trim() || undefined;
    setUi((u) => ({ ...u, saving: true }));
    const edited = details?.clock ? atClock(when.localDate, details.clock, when.tz) : null;
    const thumbnailPath = draft.method === "photo" ? await settledWithin(photoRef.current?.thumbnail) : null;
    const labelSeq = labelItemSeq(draft, edits, saveLabelAsFood);
    const result = await commitDraft(draft, edits, {
      entryId, tz: when.tz, slot: slotNow(), saveLabelAsFood, run: runRef.current ?? undefined,
      eatenAt: edited ?? photoAt() ?? when.at, title, thumbnailPath,
      ...(labelSeq !== null && title ? { labelName: title } : {}),
    });
    const saved = savedFrom(result);
    if (saved.ok && details?.saveAsRecipe === true) {
      const { input, left } = captureRecipe(keptItems(applyEdits(draft.items, edits)), result, { title, labelSeq });
      if (input) await saveRecipe(input).catch((e: unknown) => console.warn("[capture] save as recipe failed", e instanceof Error ? e.name : "unknown"));
      if (left.length) console.info("[capture] recipe left out foods not cleared for its rules", left.length);
    }
    setUi((u) => ({ ...u, saving: false }));
    if (saved.ok) { clearDraft(draft.draftId); onLogged(entryId); }
    return saved;
  }

  const dropAgain = () => setUi((u) => u.again ? { ...u, message: null, again: null } : u);
  return { draft, ...ui, setStep, dropAgain, when, slotNow, run, save, photoTaken, photoAt, discard: () => discardRun(method, runRef.current ?? undefined) };
}

export default function CaptureSheet({ open, initialMode, initialDraft, projection, onClose, onLogged, onOpenSearch, at, slot }: CaptureSheetProps): React.JSX.Element | null {
  const online = useOnline();
  const [text, setText] = useState("");
  const flow = useCaptureFlow(initialMode, initialDraft, at, slot);
  const [coachProjection, setCoachProjection] = useState<DayProjection | null>(null);
  useEffect(() => {
    if (!open || projection) return;
    const read = () => { const day = resolveDay(loadStore(), flow.when.localDate); setCoachProjection({ consumed: day.consumed, targets: day.targets }); };
    const events = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    read(); for (const ev of events) window.addEventListener(ev, read);
    return () => { for (const ev of events) window.removeEventListener(ev, read); };
  }, [open, projection, flow.when.localDate]);

  if (!open) return null;
  if (flow.draft !== null) {
    const draft = flow.draft, pAt = flow.photoAt();
    const label = draft.method === "label" && draft.labelFood ? draft.labelFood.name : undefined;
    const details: CaptureDetailsSpec = {
      ...(label ? { defaultTitle: label, nameLabel: "Food name" } : {}),
      defaultClock: clockIn(pAt ?? flow.when.at ?? new Date(), flow.when.tz),
      clockSource: pAt ? "photo" : flow.when.at ? "slot" : "now",
    };
    const dropDraft = (done: () => void) => { flow.discard(); clearDraft(draft.draftId); done(); };
    return <CaptureConfirm draft={draft} saving={flow.saving} message={flow.message} projection={projection ?? coachProjection ?? undefined}
      details={details} onSave={(edits, saveLabelAsFood, _slot, d) => flow.save(edits, saveLabelAsFood, onLogged, d)}
      onSearchManually={() => dropDraft(onOpenSearch)} onDismiss={() => dropDraft(onClose)} />;
  }

  const mode = initialMode as CaptureMethod;
  const ctx = (again?: string) => ({ ...flow.when, slot: flow.slotNow(), onStep: flow.setStep, again });
  return (
    <Sheet title={CAPTURE_LABELS[mode]} subtitle={SUBTITLE[mode]} onClose={() => { discardRun(mode); onClose(); }}>
      <div className="flex flex-col gap-4 px-1 pb-4">
        {!online ? (
          <div className="flex flex-col gap-3">
            <p className="text-caption font-normal text-graphite">Capture needs a connection. Search still works.</p>
            <Button variant="primary" size="lg" block onClick={onOpenSearch}>Search your foods</Button>
          </div>
        ) : mode === "text" ? (
          <TextCapture text={text} onChangeText={(next) => { setText(next); flow.dropAgain(); }} busy={flow.busy}
            onSubmit={() => void flow.run((again) => captureText(text, ctx(again)), captureInputKey({ method: "text", text }))} />
        ) : mode === "voice" ? (
          <VoiceCapture busy={flow.busy} onReady={(clip) => void flow.run((again) => captureMedia("voice", clip, ctx(again)), captureInputKey({ method: "voice", blob: clip }))} />
        ) : <>
          <PhotoCapture busy={flow.busy} withThumbnail={mode === "photo"} label={mode === "label" ? "Scan the label" : "Photograph the plate"}
            onReady={(photo, meta) => {
              flow.photoTaken(mode as MediaMethod, meta);
              void flow.run((again) => captureMedia(mode as MediaMethod, photo, ctx(again)), captureInputKey({ method: mode, blob: photo }));
            }} />
          <PhotoPrivacyNotice />
        </>}
        <WorkingLine active={flow.busy} step={flow.step} method={mode} />
        {flow.message !== null && <p role="status" className={MUTED_STATUS}>{flow.message}</p>}
        {flow.again && <Button size="lg" block onClick={flow.again}>I had it again</Button>}
      </div>
    </Sheet>
  );
}
