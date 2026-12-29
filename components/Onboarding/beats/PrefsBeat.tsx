"use client";

import { useId, useMemo, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { onboardingSafetyCheck } from "@/lib/coach/onboarding-safety";
import { FIELD_CLASS } from "@/components/Onboarding/facts/FactQuestion";
import TileGrid, { type Tile } from "@/components/Onboarding/TileGrid";

const HEALTH_NOTE = "That sounds like a health or allergy detail, so it is not read here.";
const HEALTH_NOTE_NO_JUMP = `${HEALTH_NOTE} Clear it and carry on; you can add more once you are set up.`;

export default function PrefsBeat({ question, helper, inputLabel, placeholder, tiles, labelFor, parse, initial, max, keepOnNone, unreadNote, onReviewSafety, onDone }: {
  question: string; helper: string; inputLabel: string; placeholder: string; tiles: readonly Tile[];
  labelFor: (id: string) => string; parse: (text: string) => { ids: string[]; none: boolean };
  initial: readonly string[] | null; max?: number; /** True when this "no" means nothing to add, not "clear my choices". */ keepOnNone?: (text: string) => boolean; unreadNote: string; onReviewSafety?: () => void; onDone: (ids: string[]) => void;
}) {
  const [questionId, inputId, readId] = [useId(), useId(), useId()]; const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>(() => [...(initial ?? [])]);
  const [listOpen, setListOpen] = useState(false); const [capNote, setCapNote] = useState(false);

  const safety = text.trim() === "" ? null : onboardingSafetyCheck(text);
  const blocked = !!safety?.blocked; const emergency = !!safety?.blocked && safety.reason === "emergency";
  const reading = useMemo(() => (text.trim() === "" || blocked ? null : parse(text)), [text, blocked, parse]);
  const unread = !!reading && reading.ids.length === 0 && !reading.none;
  const chosen = useMemo(() => {
    if (reading?.none) return keepOnNone?.(text) ? picked : [];
    const all = [...picked, ...(reading?.ids ?? []).filter((id) => !picked.includes(id))];
    return max === undefined ? all : all.slice(0, max);
  }, [picked, reading, max, keepOnNone, text]);
  const addedIds = reading ? reading.ids.filter((id) => chosen.includes(id)) : []; const leftOut = reading ? reading.ids.filter((id) => !chosen.includes(id)) : [];
  const selected = useMemo(() => new Set(chosen), [chosen]);
  const allTiles = useMemo(() => [
    ...tiles, ...chosen.filter((id) => !tiles.some((t) => t.id === id)).map((id) => ({ id, label: labelFor(id), ariaLabel: labelFor(id) })),
  ], [tiles, chosen, labelFor]);
  const toggle = (id: string, next: boolean) => {
    setCapNote(false);
    if (!next) { setPicked(chosen.filter((item) => item !== id)); return; }
    if (max !== undefined && chosen.length >= max) { setCapNote(true); return; }
    setPicked([...chosen, id]);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (!blocked && !unread) onDone(chosen); };

  return <form aria-labelledby={questionId} onSubmit={submit} className="flex w-full flex-col gap-3">
    <h2 id={questionId} className="m-0 font-display text-[28px] font-normal leading-[1.1] tracking-display-md text-charcoal">{question}</h2>
    <p className="m-0 text-caption text-graphite">{helper}</p>
    {!listOpen && <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={inputId} className="text-caption text-graphite">{inputLabel}</label>
      <input id={inputId} type="text" autoComplete="off" spellCheck={false} enterKeyHint="done" placeholder={placeholder}
        value={text} aria-describedby={readId} onChange={(e) => setText(e.target.value)} className={FIELD_CLASS} />
      <p id={readId} className="m-0 min-h-5 text-caption text-graphite" aria-live="polite">
        {addedIds.length > 0 ? `Got it: ${addedIds.map(labelFor).join(" · ")}`
          : chosen.length > 0 && (reading?.none || !text.trim()) ? `Chosen: ${chosen.map(labelFor).join(" · ")}` : ""}
      </p>
    </div>}
    {blocked && <div role="alert" className="flex flex-col items-start gap-2">
      <p className="m-0 text-caption text-alert">{emergency ? MEDICINE_EMERGENCY_REPLY : onReviewSafety ? HEALTH_NOTE : HEALTH_NOTE_NO_JUMP}</p>
      {!emergency && onReviewSafety && <Button type="button" variant="secondary" size="md" className="min-h-11" onClick={onReviewSafety}>Review health &amp; allergies</Button>}
    </div>}
    {leftOut.length > 0 && max !== undefined && <p role="status" className="m-0 text-caption text-graphite">
      {`Up to ${max}, so ${leftOut.map(labelFor).join(" · ")} ${leftOut.length === 1 ? "was" : "were"} left out. Remove one to make room.`}
    </p>}
    {unread && <p role="alert" className="m-0 text-caption text-alert">{unreadNote}</p>}
    {listOpen && <TileGrid tiles={allTiles} selected={selected} onToggle={toggle} columns={3} size="md" />}
    <div className="flex w-full gap-2">
      <Button type="button" variant="tertiary" size="md" className="min-h-11 flex-1"
        onClick={listOpen ? () => setListOpen(false) : () => { setPicked(chosen); setText(""); setListOpen(true); }}>
        {listOpen ? "Type instead" : "Just pick from the list"}
      </Button>
      <Button type="button" variant="tertiary" size="md" className="min-h-11 flex-1"
        onClick={() => { setPicked([]); setText(""); setCapNote(false); if (chosen.length === 0) onDone([]); }}>
        {chosen.length === 0 ? "None of these" : "Clear choices"}
      </Button>
    </div>
    {capNote && max !== undefined && <p role="status" className="m-0 text-caption text-graphite">Up to {max}. Tap one to swap it out.</p>}
    <Button type="submit" variant="primary" size="lg" block disabled={blocked || unread}>Next</Button>
  </form>;
}
