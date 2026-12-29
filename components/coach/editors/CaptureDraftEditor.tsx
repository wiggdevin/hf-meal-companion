"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Stepper from "@/components/Stepper";
import WorkingLine from "@/components/WorkingLine";
import AllergenFindingLines from "@/components/coach/editors/AllergenFindingLines";
import EditorPill from "@/components/coach/editors/EditorPill";
import GramsField from "@/components/coach/editors/GramsField";
import CaptureMealDetails, { type CaptureDetails, type CaptureDetailsSpec } from "@/components/coach/editors/CaptureMealDetails";
import DraftSlotPicker, {
  EDITOR_META as META, EDITOR_PRIMARY as PRIMARY, EDITOR_PRIMARY_CLASS as PRIMARY_CLASS,
  EDITOR_ROW as ROW, EDITOR_SECTION as SECTION,
} from "@/components/coach/editors/DraftSlotPicker";
import SanityNotices from "@/components/coach/editors/SanityNotices";
import ProjectedDayTotals, { type DayProjection } from "@/components/ProjectedDayTotals";
import { applyEdits, canSave, keptItems, LOW_CONFIDENCE, policyCopy, swapEdit, type DraftEdits,
  type EditedItem } from "@/lib/capture-client";
import { portionFollowUps } from "@/lib/capture/follow-ups";
import { labelItemSeq } from "@/lib/capture/label-food";
import { projectedCaptureMacros, selectedRevision } from "@/lib/capture/preview";
import type { DraftItem, ProposeResponse } from "@/lib/capture/types";
import type { CachedPortion, CachedRevision } from "@/lib/db/catalog-cache";
import { gramsForPortion } from "@/lib/log/grams";
import type { SanityAnnotation, TypicalServing } from "@/lib/log/sanity-types";
import type { SlotId } from "@/lib/types";
export type CaptureDraftEdits = { items: DraftEdits; saveLabelAsFood: boolean; slot?: SlotId; details?: CaptureDetails };
export type CaptureEditorDraft = {
  proposal: ProposeResponse; portions: Record<number, CachedPortion[]>;
  revisions?: Record<number, CachedRevision>; alternativeRevisions?: Record<string, CachedRevision>;
  slot?: SlotId; saving?: boolean; message?: string | null; commitLabel?: "save" | "log";
  canSearchManually?: boolean | "unmatched"; canEditSlot?: boolean; showDismiss?: boolean;
  blockedItemIds?: string[]; details?: CaptureDetailsSpec;
};
export type CaptureDraftLayout = (regions: { body: ReactNode; footer: ReactNode }) => ReactNode;
type EditedSanityItem = EditedItem & { sanity?: SanityAnnotation; typicalServing?: TypicalServing };
const portionPatch = (p: CachedPortion) => ({ grams: gramsForPortion(p, 1), qty: 1, unit: "portion", portionId: p.id });
function PolicyPill({ item }: { item: EditedItem }) {
  const copy = policyCopy(item.policy);
  if (copy === null) return null;
  const background = item.policy.verdict === "blocked" ? "var(--color-alert)" : "var(--color-muted)";
  return <span className="pill inline-flex shrink-0"><span className="pill-in flex h-8 items-center gap-1.5 px-3">
    <span className="rounded-full" style={{ width: 6, height: 6, background }} /><span className={SECTION}>{copy}</span>
  </span></span>;
}
function ItemRow({ item, portions, isLabel, firstRef, onEdit }: {
  item: EditedSanityItem; portions: CachedPortion[]; isLabel: boolean; firstRef?: React.RefObject<HTMLDivElement | null>;
  onEdit: (patch: Record<string, unknown>) => void;
}) {
  const def = portions.find((p) => p.isDefault);
  const typicalServing = item.typicalServing ?? (def ? { grams: def.gramWeight, label: def.description } : undefined);
  return <div style={ROW} className="flex flex-col gap-3 px-3.5 py-3 rounded-2xl">
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-caption font-normal">{item.label}</span>
        {item.foodRefId === null && !isLabel && <span className={META}>No match yet. Choose one below, or remove it.</span>}
        {item.confidence < LOW_CONFIDENCE && <span className={SECTION}>Best guess. Check it.</span>}
      </div><PolicyPill item={item} />
    </div>
    {(item.policy.allergens?.length ?? 0) > 0 && <div className="flex flex-col gap-1" aria-label="Allergens">
      <AllergenFindingLines findings={item.policy.allergens ?? []} /></div>}
    <div ref={firstRef}><Stepper label="Grams" value={item.grams} step={5} unit="g"
      onChange={(g) => onEdit({ grams: Math.max(0, g), qty: Math.max(0, g), unit: "g", portionId: null })} /></div>
    <GramsField value={item.grams} label={`Exact grams of ${item.label}`}
      onGrams={(g) => onEdit({ grams: g, qty: g, unit: "g", portionId: null })} />
    <SanityNotices sanity={item.sanity} policy={item.policy} typicalServing={typicalServing} grams={item.grams}
      onUseTypical={(s) => onEdit({ grams: s.grams, qty: s.grams, unit: "g", portionId: null })} />
    {portions.length > 0 && <div className="flex flex-col gap-2"><span className={SECTION}>Portion</span>
      <div className="flex flex-wrap gap-1.5">{portions.map((p) => <EditorPill key={p.id} active={item.portionId === p.id}
        onClick={() => onEdit(portionPatch(p))}>{p.description} · {p.gramWeight} g</EditorPill>)}</div></div>}
    {item.alternatives.length > 0 && <div className="flex flex-col gap-2"><span className={SECTION}>Try another match</span>
      <div className="flex flex-wrap gap-1.5">{item.alternatives.slice(0, 3).map((alt) => <EditorPill key={alt.foodRefId}
        onClick={() => onEdit(swapEdit(item, alt))}>{alt.label}</EditorPill>)}</div></div>}
    <button type="button" onClick={() => onEdit({ removed: true })}
      className={`tap h-11 self-start px-1 text-left ${SECTION}`}>Remove</button>
  </div>;
}
export default function CaptureDraftEditor({
  draft, projection, onCommit, onSearchManually, onDismiss, onRerunAsLabel, autoFocusGrams = false, renderLayout,
}: {
  draft: CaptureEditorDraft; projection?: DayProjection; onCommit: (edits: CaptureDraftEdits) => void;
  onSearchManually: () => void; onDismiss: () => void; onRerunAsLabel?: () => void;
  autoFocusGrams?: boolean; renderLayout?: CaptureDraftLayout;
}) {
  const followId = useId(), firstGrams = useRef<HTMLDivElement | null>(null);
  const [edits, setEdits] = useState<DraftEdits>({}), [slot, setSlot] = useState<SlotId | undefined>(draft.slot);
  const [saveLabel, setSaveLabel] = useState(draft.proposal.method === "label"), [rerunUsed, setRerunUsed] = useState(false);
  const [details, setDetails] = useState<CaptureDetails>({ title: draft.details?.defaultTitle ?? "", clock: null, saveAsRecipe: false });
  const blockedIds = new Set(draft.blockedItemIds ?? []);
  const items = (applyEdits(draft.proposal.items, edits) as EditedSanityItem[]).map((item) =>
    item.foodRefId !== null && blockedIds.has(item.foodRefId)
      ? { ...item, policy: { ...item.policy, verdict: "blocked" as const } } : item);
  const kept = keptItems(items), labelSeq = labelItemSeq(draft.proposal, edits, saveLabel);
  const added = projectedCaptureMacros(kept, draft, { seq: labelSeq, per100g: draft.proposal.labelFood?.per100g });
  const ready = canSave(items, labelSeq) && draft.saving !== true;
  const commitCopy = draft.commitLabel === "save" ? `Save ${kept.length} item${kept.length === 1 ? "" : "s"}` : "Log it";
  useEffect(() => {
    if (autoFocusGrams && draft.proposal.method === "photo") firstGrams.current?.querySelector("button")?.focus();
  }, [autoFocusGrams, draft.proposal.method]);
  const edit = (seq: number, patch: Record<string, unknown>) => setEdits((c) => ({ ...c, [seq]: { ...c[seq], ...patch } }));
  // Another match replaces the label, so the button is off then; a tap takes the label back.
  const toggleLabel = () => {
    setSaveLabel(labelSeq === null);
    const first = items[0];
    // Only another match's portion goes with it; one picked for the label stays.
    if (labelSeq === null && first) edit(first.seq, { removed: undefined, ...(edits[first.seq]?.foodRefId ? {
      foodRefId: undefined, label: undefined, catalogFoodRevisionId: undefined, qty: undefined, unit: undefined, portionId: undefined,
      ...(first.portionId !== null ? { grams: undefined } : {}) } : {}) });
  };
  const portionsOf = (item: EditedSanityItem): CachedPortion[] =>
    item.foodRefId === draft.proposal.items.find((r) => r.seq === item.seq)?.foodRefId ? draft.portions[item.seq] ?? []
      : selectedRevision(item, draft)?.portions.filter((p) => Number.isFinite(p.gramWeight) && p.gramWeight > 0) ?? [];
  const questions = portionFollowUps(draft.proposal.items as readonly DraftItem[], items, portionsOf);
  const labelFood = draft.proposal.method === "label" ? draft.proposal.labelFood : null;
  const body = <>
    {draft.proposal.notes.map((n) => <p key={n} className={META}>{n}</p>)}
    {!items.length && <p className="text-caption font-normal text-graphite">Nothing came back to check. Search your foods instead.</p>}
    {questions.length > 0 && <div className="flex flex-col gap-2">
      {questions.map((q) => <div key={q.seq} role="group" aria-labelledby={`${followId}-${q.seq}`}
        style={ROW} className="flex flex-col gap-2 px-3.5 py-3 rounded-2xl">
        <span id={`${followId}-${q.seq}`} className="text-caption font-normal">{q.question}</span>
        <div className="flex flex-wrap gap-1.5">{q.choices.map((p) => <EditorPill key={p.id}
          active={q.answeredPortionId === p.id} onClick={() => edit(q.seq, portionPatch(p))}>
          {p.description} · {p.gramWeight} g</EditorPill>)}</div>
      </div>)}
      <p className={`m-0 px-1.5 ${META}`}>Optional. You can set the grams below instead.</p>
    </div>}
    {items.filter((i) => !i.removed).map((item, i) => <ItemRow key={item.seq} item={item} portions={portionsOf(item)} isLabel={item.seq === labelSeq}
      firstRef={i === 0 ? firstGrams : undefined} onEdit={(patch) => edit(item.seq, patch)} />)}
    {projection && kept.length > 0 && (added ? <ProjectedDayTotals projection={projection} added={added} />
      : <p role="status" className="m-0 text-caption text-muted">Resolve each food and portion to preview day totals.</p>)}
    {labelFood && <div style={ROW} className="flex flex-col gap-2 px-3.5 py-3 rounded-2xl">
      <span className="text-caption font-normal">{labelFood.name}</span>
      {labelFood.brand && <span className={META}>{labelFood.brand}</span>}
      <div className="flex flex-col gap-1" aria-label="Allergens on this label">
        {labelFood.ingredientsText && <span className={META}>{labelFood.ingredientsText}</span>}
        <AllergenFindingLines findings={labelFood.allergenWarnings ?? []} />
      </div>
      <button type="button" onClick={toggleLabel} aria-pressed={labelSeq !== null}
        className={`tap h-11 self-start px-1 ${SECTION}`}>{labelSeq !== null ? "Saving as my food" : "Save as my food"}</button>
    </div>}
    {draft.details && kept.length > 0 && <CaptureMealDetails spec={draft.details} value={details} onChange={setDetails} />}
    {draft.canEditSlot !== false && slot !== undefined && <DraftSlotPicker value={slot} onChange={setSlot} />}
  </>;
  const footer = <div className="flex flex-col gap-2 pt-1">
    <button type="button" disabled={!ready} className={`btn-ink tap w-full disabled:opacity-40 ${PRIMARY_CLASS}`} style={PRIMARY}
      onClick={() => onCommit({ items: edits, saveLabelAsFood: saveLabel,
        ...(slot === undefined ? {} : { slot }), ...(draft.details ? { details } : {}) })}>
      {draft.saving ? "Saving" : commitCopy}</button>
    <WorkingLine active={draft.saving === true} step="commit" />
    {draft.message && <p role="status" className={`px-1.5 ${META}`}>{draft.message}</p>}
    {(draft.canSearchManually === "unmatched"
      ? !kept.length || kept.some((i) => i.foodRefId === null) : draft.canSearchManually !== false) && (
      <button type="button" disabled={draft.saving === true} onClick={onSearchManually}
        className={`tap h-11 self-center px-4 disabled:opacity-40 ${SECTION}`}>Search manually</button>)}
    {draft.proposal.method === "photo" && onRerunAsLabel && !rerunUsed && <button type="button" disabled={draft.saving === true}
      onClick={() => { setRerunUsed(true); onRerunAsLabel(); }}
      className={`tap h-11 self-center px-4 disabled:opacity-40 ${SECTION}`}>This was a nutrition label</button>}
    {draft.showDismiss !== false && <button type="button" disabled={draft.saving === true} onClick={onDismiss}
      className={`tap h-11 self-center px-4 disabled:opacity-40 ${SECTION}`}>Dismiss</button>}
  </div>;
  return renderLayout ? renderLayout({ body, footer }) : <div className="flex flex-col gap-3 px-1">{body}{footer}</div>;
}
