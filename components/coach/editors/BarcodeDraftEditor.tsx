"use client";
import { useState } from "react";
import Stepper from "@/components/Stepper";
import WorkingLine from "@/components/WorkingLine";
import AllergenCheck from "@/components/coach/editors/AllergenCheck";
import GramsField from "@/components/coach/editors/GramsField";
import EditorPill from "@/components/coach/editors/EditorPill";
import DraftSlotPicker, {
  EDITOR_META as META, EDITOR_PRIMARY as PRIMARY, EDITOR_PRIMARY_CLASS as PRIMARY_CLASS,
  EDITOR_ROW as ROW, EDITOR_SECTION as SECTION,
} from "@/components/coach/editors/DraftSlotPicker";
import SanityNotices from "@/components/coach/editors/SanityNotices";
import ProjectedDayTotals, { type DayProjection } from "@/components/ProjectedDayTotals";
import { toCachedRevision, type BarcodeMatch, type BarcodeResponse } from "@/lib/barcode/client";
import { liveStrip } from "@/lib/log-client";
import type { SanityAnnotation, TypicalServing } from "@/lib/log/sanity-types";
import { reasonLabel } from "@/lib/policy/reason-words";
import type { SlotId } from "@/lib/types";
type SanityBarcodeMatch = BarcodeMatch & { sanity?: SanityAnnotation; typicalServing?: TypicalServing };
export type BarcodeDraftEdits = { match: BarcodeMatch; portionId: number | null; qty: number; grams: number; slot: SlotId };
export type BarcodeEditorDraft = {
  response: BarcodeResponse; slot: SlotId; saving?: boolean; error?: string | null;
  canSearchManually?: boolean; canEditSlot?: boolean; showSearchManually?: boolean; showDismiss?: boolean;
};
export const searchHintText = (h: { brand?: string; name?: string }) => [h.brand, h.name].filter((p) => p?.trim()).join(" ").trim();
export const labelForBlockedReason = (reason: string | undefined) => reasonLabel(reason, "Off-plan");
export const gramsFor = (m: BarcodeMatch, pid: number | null, qty: number, g: number | null = null) =>
  Math.round((m.portions.find((c) => c.id === pid)?.gramWeight ?? g ?? 100) * qty * 10) / 10;
export function badgeFor(m: BarcodeMatch): { tone: "alert" | "amber" | "none"; label: string } {
  if (m.policy.verdict === "blocked") return { tone: "alert", label: labelForBlockedReason(m.policy.reason) };
  return m.policy.verdict === "unverified"
    ? { tone: "amber", label: `${m.offlineNote === "rules_changed" ? "Not verified, your food rules may have changed" : m.ingredientsText || m.offlineNote ? "Not verified" : "No ingredient list"} — check the pack` } : { tone: "none", label: "" };
}
function Badge({ match }: { match: BarcodeMatch }) {
  const b = badgeFor(match);
  return b.tone === "none" ? null : <span className="pill inline-flex">
    <span className={`pill-in  flex h-[30px] items-center px-3 text-tiny font-normal ${b.tone === "alert" ? "text-alert" : "text-amber"}`}>
      {b.label}</span>
  </span>;
}
const defPortion = (m: BarcodeMatch | null) => m?.portions.find((p) => p.isDefault)?.id ?? m?.portions[0]?.id ?? null;
export default function BarcodeDraftEditor({
  draft, projection, onCommit, onSearchManually, onDismiss, onFavorite, onMatchChange,
}: {
  draft: BarcodeEditorDraft; projection?: DayProjection; onCommit: (edits: BarcodeDraftEdits) => void;
  onSearchManually: (hint: string) => void; onDismiss: () => void;
  onFavorite?: (foodRefId: string) => void; onMatchChange?: (match: BarcodeMatch) => void;
}) {
  const first = draft.response.status === "resolved" ? draft.response.match
    : draft.response.status === "ambiguous" ? draft.response.matches[0] : null;
  const [picked, setPicked] = useState<BarcodeMatch | null>(draft.response.status === "resolved" ? first : null);
  const [portionId, setPortionId] = useState<number | null>(() => defPortion(first));
  const [qty, setQty] = useState(1), [explicitGrams, setExplicitGrams] = useState<number | null>(null);
  const [slot, setSlot] = useState(draft.slot), [starred, setStarred] = useState(false);
  const saving = draft.saving === true;
  const dismissBtn = draft.showDismiss !== false && <button type="button" disabled={saving} onClick={onDismiss}
    className={`tap h-11 self-center px-4 disabled:opacity-40 ${SECTION}`}>Dismiss</button>;
  if (draft.response.status === "not_found") {
    const hint = searchHintText(draft.response.searchHint);
    return <div className="flex flex-col gap-3">
      <p className={`m-0 ${META}`}>Barcode {draft.response.gtin14}</p>
      <p className={`m-0 ${META}`}>We do not know this barcode yet.</p>
      {draft.showSearchManually !== false && <button type="button" disabled={draft.canSearchManually === false}
        onClick={() => onSearchManually(hint)} className={`btn-ink tap w-full disabled:opacity-40 ${PRIMARY_CLASS}`}
        style={PRIMARY}>Search for it instead</button>}
      {dismissBtn}
    </div>;
  }
  if (draft.response.status === "ambiguous" && picked === null) return <div className="flex flex-col gap-2">
    {draft.response.matches.map((m) => <button key={m.revisionId} type="button"
      onClick={() => { setPicked(m); onMatchChange?.(m); setExplicitGrams(null); setPortionId(defPortion(m)); }}
      className="tap flex w-full items-center gap-3 rounded-2xl px-3.5 py-3 text-left" style={ROW}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-caption font-normal">{m.description}</span>
        <span className={META}>{[m.brand, m.attribution].filter(Boolean).join(" · ")}</span>
      </span><Badge match={m} />
    </button>)}{dismissBtn}
  </div>;
  const match = (picked ?? first) as SanityBarcodeMatch | null;
  if (!match) return null;
  const grams = gramsFor(match, portionId, qty, explicitGrams);
  return <div className="flex flex-col gap-4">
    <AllergenCheck match={match} />
    <div className="flex items-center justify-between gap-3"><Badge match={match} />
      {onFavorite && <button type="button" aria-label="Favourite this food" aria-pressed={starred}
        onClick={() => { setStarred(true); onFavorite(match.foodRefId); }}
        className="tap flex items-center justify-center rounded-full text-graphite" style={{ width: 44, height: 44 }}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill={starred ? "currentColor" : "none"}
          stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" />
        </svg>
      </button>}
    </div>
    <div className="flex flex-col gap-2"><span className={SECTION}>Portion</span>
      <div className="flex flex-wrap gap-2">
        {match.portions.map((p) => <EditorPill key={p.id} active={p.id === portionId}
          onClick={() => { setPortionId(p.id); setExplicitGrams(null); }}>{p.gramWeight} g · {p.description}</EditorPill>)}
        <EditorPill active={portionId === null && (explicitGrams ?? 100) === 100}
          onClick={() => { setPortionId(null); setExplicitGrams(100); }}>100 g</EditorPill>
      </div>
    </div>
    <Stepper label="How many" value={qty} step={0.25} helperText={`${grams} g`}
      onChange={(n) => setQty(Math.max(0.25, Math.round(n * 4) / 4))} />
    <GramsField value={grams} onGrams={(n) => {
      if (Math.round(n * 10) / 10 > 0) { setPortionId(null); setExplicitGrams(n); setQty(1); }
    }} />
    {projection && <ProjectedDayTotals projection={projection} added={liveStrip(toCachedRevision(match, draft.response.gtin14), grams)} />}
    <SanityNotices sanity={match.sanity} policy={match.policy} typicalServing={match.typicalServing} grams={grams}
      onUseTypical={(s) => {
        const p = match.portions.find((c) => Math.abs(c.gramWeight - s.grams) < 0.1);
        setPortionId(p?.id ?? null); setExplicitGrams(p ? null : s.grams); setQty(1);
      }} />
    {draft.canEditSlot !== false && <DraftSlotPicker value={slot} onChange={setSlot} />}
    {match.ingredientsText && <div className="flex flex-col gap-1">
      <span className={SECTION}>Ingredients</span><p className={`m-0 ${META}`}>{match.ingredientsText}</p>
    </div>}
    {match.attribution && <p className={`m-0 ${META}`}>{match.attribution}</p>}
    <div className="flex flex-col gap-2 pt-1">
      <WorkingLine active={saving} step="commit" />
      {draft.error && <p role="status" className="m-0 text-tiny font-normal text-alert">{draft.error}</p>}
      <button type="button" disabled={saving} onClick={() => onCommit({ match, portionId, qty, grams, slot })}
        className={`btn-ink tap w-full disabled:opacity-40 ${PRIMARY_CLASS}`} style={PRIMARY}>Log it</button>
      {draft.showSearchManually !== false && <button type="button" disabled={saving || draft.canSearchManually === false}
        onClick={() => onSearchManually(match.description)}
        className={`tap h-11 self-center px-4 disabled:opacity-40 ${SECTION}`}>Search manually</button>}
      {dismissBtn}
    </div>
  </div>;
}
