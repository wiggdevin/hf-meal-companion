"use client";

import { accountHandle } from "@/lib/device/account";
import MealTimeline from "./MealTimeline";
import styles from "./MealTimeline.module.css";
import dark from "./AfterDarkCards.module.css";
import { useMealReschedule } from "./useMealReschedule";
import { Fragment, useEffect, useState } from "react";
import { CaptureGlyph } from "@/components/CaptureGlyph";
import { captureMetaFrom, type CaptureMeta } from "@/lib/capture-client";
import { entryMacros } from "@/lib/resolve";
import { illustrativeMealImage } from "@/lib/today/meal-art";
import EntryArt from "@/components/EntryArt";
import { useEntryThumbnail } from "@/lib/media/thumbnail-client";
import { ALERT_PILL, formatTime } from "@/components/SlotCard";
import { feedbackStateProps, type ActionFeedbackPhase } from "@/components/ui/ActionFeedback";
import KcalText from "@/components/ui/KcalText";
import Button from "@/components/ui/Button";
import { getRow } from "@/lib/sync/idb";
import { PARTIAL_NOTE, eatenBound, withBound } from "@/lib/nutrition-display";
import type { Macros, LoggedFood } from "@/lib/types";
import { MEAL_TITLE } from "@/lib/design/meal-type";

export const STALE_LINE = "Logged. Details are still catching up.";
export const UNSAVED_LINE = "Not saved yet. Tap to try again.";
export const LOST_LINE = "Not saved. Log it again.";
export const NOT_SAVED_LINE = "Not saved. Try again.";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const round = (n: number) => String(Math.round(n));
const hasMeasuredSnapshot = (e: LoggedFood) => (e.items ?? []).some((i) => Object.keys(i.snapshot ?? {}).length > 0);
const pad2 = (n: number) => String(n).padStart(2, "0");

function MealIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 12h16" /><path d="M5 12a7 7 0 0 1 14 0" /><path d="M3 16h18" />
  </svg>;
}

function localClock(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "12:00" : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function clockLabel(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(m)} ${h >= 12 ? "pm" : "am"}`;
}
function loggedTime(at: string): string | null {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : formatTime(`${pad2(d.getHours())}:${pad2(d.getMinutes())}`);
}

const SLOT_LABELS: Record<string, string> = {
  "pouches-pre": "Pre-training carbs", "post-refuel": "Post-training refuel",
  "hot-chocolate": "Hot chocolate", coffee: "Coffee", snack: "Snack",
};

export function slotLabel(entry: LoggedFood): string {
  if (entry.slot?.startsWith("meal-")) return entry.slot.replace("meal-", "Meal ");
  if (entry.slot && SLOT_LABELS[entry.slot]) return SLOT_LABELS[entry.slot];
  return (entry.items ?? []).map((item) => item.name).filter(Boolean).join(" & ") || entry.name || "Logged food";
}

export function macroLine(e: LoggedFood, m: Macros, measured: boolean, _pending: boolean): string {
  const amount = e.massUnknown ? `${fmt(e.qty)} × ${e.portionLabel}`
    : measured ? `${fmt(e.grams)} g`
      : e.items ? `${e.items.length} item${e.items.length === 1 ? "" : "s"}` : `${fmt(e.qty)} × ${e.portionLabel}`;
  if (!measured && (e.items?.length ?? 0) > 0) return `${amount} · kcal pending`;
  const figures = [`${round(m.kcal)} kcal`, `${round(m.protein)} PRO`, `${round(m.carbs)} CAR`, `${round(m.fat)} FAT`];
  if (e.nutritionPartial === true) return `${amount} · ${withBound(figures.join(", "), eatenBound(true))}`;
  return [amount, ...figures].join(" · ");
}

function EntryText({ e, m, measured, pending, stale, unsaved, lost, meta, previewTime }: {
  e: LoggedFood; m: Macros; measured: boolean; pending: boolean; stale?: boolean; unsaved?: boolean; lost?: boolean;
  meta?: CaptureMeta; previewTime?: string | null;
}) {
  const time = previewTime ? clockLabel(previewTime) : loggedTime(e.at);
  return <>
    <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <span className={`flex min-w-0 items-center gap-1.5 truncate ${MEAL_TITLE.compact}`}>
        {pending && <span aria-label="Not synced yet" title="Not synced yet" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber" />}
        {meta ? <span role="img" aria-label={`Logged by ${meta.method}`} className="shrink-0 text-muted"><CaptureGlyph method={meta.method} size={16} /></span>
          : e.items ? <MealIcon /> : null}
        {e.name}
      </span>
      {time && <span className="shrink-0 text-tiny font-normal tabular-nums text-muted">{time} · {slotLabel(e)}</span>}
    </span>
    <span className="text-tiny font-normal leading-body-sm tabular-nums text-muted">
      {macroLine(e, m, measured, pending).split(" · ").map((part, index) => <Fragment key={index}>
        {index > 0 && "\u00a0· "}{part.split(", ").map((piece, at) => <Fragment key={at}>
          {at > 0 && ", "}<span className="whitespace-nowrap"><KcalText text={piece} /></span></Fragment>)}
      </Fragment>)}
      {e.flags?.length ? <span className="text-amber"> · off-plan</span> : null}
      {(e.nutritionPartial || e.massUnknown) && (measured || !e.items?.length)
        ? <span className="text-muted" data-partial=""> · {PARTIAL_NOTE}</span> : null}
    </span>
    {stale && !pending && !unsaved && !lost && <span className="text-tiny font-normal text-muted">{STALE_LINE}</span>}
    {lost && !pending && <span className="text-tiny font-normal text-alert">{LOST_LINE}</span>}
    {meta?.lowConfidence && <span className="text-tiny font-normal text-muted">Best guess. Check it.</span>}
    {e.note && <span className="truncate text-tiny font-normal italic text-muted">“{e.note}”</span>}
  </>;
}

function EntryPills({ e, measured, onOpen, onDetails }: { e: LoggedFood; measured: boolean; onOpen: (id: string) => void; onDetails?: (id: string) => void }) {
  return <span className={`flex shrink-0 items-center gap-2 ${dark.loggedPills}`}>
    {measured && onDetails && <Button size="sm" onClick={() => onDetails(e.id)}>Nutrients</Button>}
    <Button size="sm" onClick={() => onOpen(e.id)}>{e.note ? "Edit note" : "Add note"}</Button>
  </span>;
}

export function LoggedExtraCard({
  entry: e, pending, stale, unsaved, lost, onOpen, onDetails, onRetry, retryState, onTimeChange,
}: {
  entry: LoggedFood; pending: boolean; stale?: boolean; unsaved?: boolean; lost?: boolean;
  onOpen: (id: string) => void; onDetails?: (id: string) => void; onRetry?: (id: string) => void;
  retryState?: ActionFeedbackPhase; onTimeChange?: (time: string) => void | Promise<void>;
}) {
  const meta = useCaptureMeta(e.id)[e.id];
  const m = entryMacros(e);
  const measured = hasMeasuredSnapshot(e);
  const thumb = useEntryThumbnail(meta?.method === "photo" && !pending ? e.id : null);
  const snackImage = e.slot === "snack" && !thumb ? illustrativeMealImage(e.name, e.items ?? []) : null;
  const gesture = useMealReschedule(localClock(e.at), onTimeChange);
  const shownTime = gesture.preview ?? localClock(e.at);
  const pendingProps = feedbackStateProps(pending ? "pending" : undefined);
  const retryProps = feedbackStateProps(retryState);
  const showNotSaved = !unsaved && !pending && e.notSaved;

  const cardProps = {
    ref: gesture.ref,
    "data-rescheduling": gesture.preview !== null ? "true" : undefined,
    style: {
      position: "relative" as const,
      userSelect: "none" as const,
      opacity: gesture.preview !== null ? 0.35 : undefined,
      zIndex: gesture.preview !== null ? 20 : undefined,
    },
  };

  return (
    <div {...cardProps}
      className={`meal-card block min-w-0 w-full max-w-full ${styles.card} ${e.slot === "snack" ? dark.snackTicket : ""} ${pendingProps.className}`}
      data-feedback-state={pendingProps["data-feedback-state"]} data-after-dark-snack={e.slot === "snack" ? "true" : undefined}>
      {gesture.timeline && <MealTimeline position={gesture.timeline} time={shownTime} name={e.name} />}
      {(gesture.saving || gesture.error) && <span role={gesture.error ? "alert" : "status"}
        className={`pointer-events-none absolute -top-3 right-4 z-20 rounded-full px-4 py-2 text-tiny shadow-lg ${gesture.error ? ALERT_PILL : "bg-primary text-on-primary"}`}>
        {gesture.error ?? (gesture.saving ? "Saving time…" : `${clockLabel(shownTime)} · Release to save`)}
      </span>}
      <span className={`logged-card-in items-center gap-[14px] px-[18px] py-4 ${dark.loggedRow} ${e.slot === "snack" ? "" : "elev-1"}`}>
        <EntryArt snack={e.slot === "snack"} thumb={thumb} image={snackImage} />
        <button type="button" data-card-edit="true" className={`tap flex min-w-0 flex-col gap-1.5 text-left ${dark.loggedText}`}
          onClick={(event) => { if (gesture.consumeSuppressedClick() && event.detail !== 0) return; onOpen(e.id); }}>
          <EntryText e={e} m={m} measured={measured} pending={pending} stale={stale} unsaved={unsaved} lost={lost} meta={meta} previewTime={gesture.preview} />
          {snackImage && <span className="text-[12px] uppercase tracking-[0.08em] text-muted">Illustrative photo</span>}
        </button>
        <EntryPills e={e} measured={measured} onOpen={onOpen} onDetails={onDetails} />
      </span>
      {(unsaved || showNotSaved) && (
        <button type="button" onClick={() => onRetry?.(e.id)} {...retryProps} disabled={retryState === "pending"}
          title={unsaved ? undefined : e.notSaved}
          className={`tap w-full px-[18px] pb-3 text-left text-tiny font-normal text-alert ${retryProps.className}`}>
          {unsaved ? UNSAVED_LINE : NOT_SAVED_LINE}
        </button>
      )}
    </div>
  );
}

export function useCaptureMeta(ids: string): Record<string, CaptureMeta> {
  const [meta, setMeta] = useState<Record<string, CaptureMeta>>({});
  useEffect(() => {
    let live = true;
    const h = accountHandle();
    void (async () => {
      const found: Record<string, CaptureMeta> = {};
      for (const id of ids === "" ? [] : ids.split(",")) {
        const row = await getRow(h, "log_entries", id).catch(() => undefined);
        const entry = captureMetaFrom(row);
        if (entry !== null) found[id] = entry;
      }
      if (live) setMeta(found);
    })();
    return () => { live = false; };
  }, [ids]);
  return meta;
}
