"use client";
import { useEffect, useRef, useState } from "react";
import type { DayProjection } from "@/components/ProjectedDayTotals";
import BarcodeDraftEditor, { labelForBlockedReason, type BarcodeDraftEdits } from "@/components/coach/editors/BarcodeDraftEditor";
import CaptureDraftEditor, { type CaptureDraftEdits } from "@/components/coach/editors/CaptureDraftEditor";
import { useCaptureRevisions } from "@/components/coach/editors/useCaptureRevisions";
import type { LogDraftBlockContext, LogDraftCommit } from "@/components/coach/blocks/context";
import { toCachedRevision } from "@/lib/barcode/client";
import { commitDraft } from "@/lib/capture-client";
import { draftEatenAt, draftZone } from "@/lib/capture/draft-eaten-at";
import { photoCopyFor } from "@/lib/capture/photo-copy";
import type { ProposeResponse } from "@/lib/capture/types";
import { offPlanFor } from "@/lib/catalog-client";
import { currentAccountOrNull } from "@/lib/device/account";
import { commitLogEntry, LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { buildCommitRequest } from "@/lib/log-client";
import { catalogCard, scanItemAmount } from "@/lib/log/catalog-card";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { opIdFor } from "@/lib/log/op-id";
import { savedFrom } from "@/lib/log/outcome";
import { NUTRITION_UNCHECKED_COPY, commitNutritionUnchecked } from "@/lib/nutrition-display";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { SlotId } from "@/lib/types";
import type { LogDraftBlockV1, ResolvedBarcodeDraft } from "@/lib/coach/ui-blocks";
import Notice from "@/components/ui/Notice";
import AiLabel from "@/components/ui/AiLabel";
const VALID_SLOTS = new Set<string>([
  "coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate",
]);
const META = "text-tiny font-normal text-muted";
const slotOf = (b: LogDraftBlockV1): SlotId => (VALID_SLOTS.has(b.slot ?? "") ? (b.slot as SlotId) : "meal-1");
const isBarcode = (d: LogDraftBlockV1["draft"]): d is ResolvedBarcodeDraft => "status" in d;
const isCapture = (d: LogDraftBlockV1["draft"]): d is ProposeResponse => "draftId" in d;
const savedNote = (r: Parameters<typeof commitNutritionUnchecked>[0]) =>
  commitNutritionUnchecked(r) ? NUTRITION_UNCHECKED_COPY : undefined;
function summaryOf(b: LogDraftBlockV1): string {
  if (isBarcode(b.draft)) return b.draft.match.description;
  return b.draft.items.length === 1 ? b.draft.items[0].label : `${b.draft.items.length} items`;
}
function useDayProjection(localDate: string): DayProjection | undefined {
  const [projection, setProjection] = useState<DayProjection>();
  useEffect(() => {
    const read = () => { const d = resolveDay(loadStore(), localDate); setProjection({ consumed: d.consumed, targets: d.targets }); };
    const evs = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    read(); evs.forEach((ev) => window.addEventListener(ev, read));
    return () => evs.forEach((ev) => window.removeEventListener(ev, read));
  }, [localDate]);
  return projection;
}
function timing(block: LogDraftBlockV1, accountTz: string, savedAt?: string) {
  const tz = draftZone(block, accountTz), at = tz ? draftEatenAt(block, tz, new Date(), savedAt) : null;
  if (!tz || !at) throw new Error("That draft date is no longer available.");
  return { tz, at, entryId: opIdFor(block.id, undefined) };
}
async function commitBarcode(b: LogDraftBlockV1, edits: BarcodeDraftEdits, tz0: string, savedAt?: string): Promise<LogDraftCommit> {
  if (!isBarcode(b.draft)) throw new Error("That barcode draft is no longer available.");
  const { tz, at, entryId } = timing(b, tz0, savedAt), itemId = opIdFor(`${b.id}:item:0`, undefined);
  const revision = toCachedRevision(edits.match, b.draft.gtin14);
  const req = buildCommitRequest({ entryId, eatenAt: at, tz, slot: edits.slot, method: "barcode",
    items: [{ id: itemId, foodRefId: edits.match.foodRefId, revision, ...scanItemAmount(edits) }] });
  const entry = catalogCard({ revision, entryId, itemId, foodRefId: edits.match.foodRefId, grams: edits.grams, qty: edits.qty, at,
    portion: edits.match.portions.find((p) => p.id === edits.portionId) ?? null, flags: offPlanFor(edits.match) });
  const res = await commitLogEntry(req, { timingPath: "barcode", optimistic: { date: req.local_date, entry } });
  const saved = savedFrom(res); if (!saved.ok) throw new Error(saved.message);
  return { entryIds: [entryId], summary: edits.match.description, saved: savedNote(res) };
}
async function commitCapture(b: LogDraftBlockV1, e: CaptureDraftEdits, tz0: string, savedAt?: string): Promise<LogDraftCommit> {
  if (!isCapture(b.draft)) throw new Error("That photo draft is no longer available.");
  const { tz, at: eatenAt, entryId } = timing(b, tz0, savedAt);
  const res = await commitDraft(b.draft, e.items, { entryId, eatenAt, tz, slot: e.slot ?? slotOf(b), saveLabelAsFood: e.saveLabelAsFood,
    thumbnailPath: photoCopyFor(currentAccountOrNull(), b.draft.draftId) });
  const saved = savedFrom(res); if (!saved.ok) throw new Error(saved.message);
  const removed = new Set(Object.entries(e.items).filter(([, x]) => x.removed === true).map(([s]) => Number(s)));
  const names = b.draft.items.filter((i) => !removed.has(i.seq)).map((i) => e.items[i.seq]?.label ?? i.label);
  return { entryIds: [entryId], summary: names.length === 1 ? names[0] : `${names.length} items`, saved: savedNote(res) };
}
function PhotoPreview({ block, ctx }: { block: LogDraftBlockV1; ctx: LogDraftBlockContext }) {
  const [missing, setMissing] = useState(false), url = ctx.photoUrl?.(block);
  if (!url || missing) return <span className="pill inline-flex self-start"><span className={`pill-in px-3 py-2 ${META}`}>
    Photo attached</span></span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="Photo attached" onError={() => setMissing(true)} className="h-24 w-full rounded-xl object-cover" />;
}
export default function LogDraftBlock({ block, ctx }: { block: LogDraftBlockV1; ctx: LogDraftBlockContext }) {
  const [status, setStatus] = useState(block.status), [entryIds, setEntryIds] = useState(block.entryIds ?? []);
  const [summary, setSummary] = useState(() => summaryOf(block)), [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const claimed = useRef(false), completedCommit = useRef<LogDraftCommit | null>(null);
  const { portions, revisions, alternativeRevisions } = useCaptureRevisions(isCapture(block.draft) ? block.draft : null);
  const projection = useDayProjection(block.localDate);
  const update = async (next: LogDraftBlockV1["status"], ids?: string[]) => {
    await ctx.onBlockStatus(block.id, next, ids); setStatus(next); setEntryIds(ids ?? []);
  };
  const guarded = async (fn: () => Promise<void>, fallback: string) => {
    if (claimed.current) return;
    claimed.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (cause) { setError(cause instanceof Error ? cause.message : fallback); }
    finally { claimed.current = false; setBusy(false); }
  };
  const runCommit = (work: () => Promise<LogDraftCommit>) => void guarded(async () => {
    const c = completedCommit.current ?? await work();
    completedCommit.current = c; setSummary(c.summary); setSaved(c.saved ?? null);
    try { await update("committed", c.entryIds); } catch { setError("Logged, but the card status did not save. Tap Log it to retry."); }
  }, "That did not save. Try again.");
  const dismiss = () => void guarded(() => update("dismissed"), "That card status did not save. Try again.");
  const undo = () => void guarded(async () => {
    const remove = ctx.deleteEntry ?? forgetLoggedEntry;
    await Promise.all(entryIds.map((id) => remove(block.localDate, id))); await update("dismissed");
  }, "That could not be undone.");
  const onSearch = () => { if (!claimed.current) ctx.onSearchManually(block); };
  return <div className="shell"><div className="surface card-sm card-ivory flex flex-col">
    {status !== "dismissed" && <AiLabel className="self-start" provenance={block.provenance ?? block.draft.provenance} />}
    {status !== "dismissed" && block.source === "capture" && <PhotoPreview block={block} ctx={ctx} />}
    {status === "committed" && <div className="flex flex-col gap-2">
      <p className="m-0 text-caption font-normal text-charcoal">{summary}</p>
      <p className={`m-0 ${META}`}>{saved ?? "Logged"}</p>
      <button type="button" disabled={busy} onClick={undo} style={{ minHeight: 44 }}
        className="tap self-start px-1 text-tiny font-normal text-graphite disabled:opacity-40">Undo</button>
    </div>}
    {status === "dismissed" && <p className={`m-0 ${META}`}>Dismissed</p>}
    {status === "pending" && block.policy.blocked && block.source === "barcode" && (
      <Notice tone="error" title={labelForBlockedReason(block.policy.reason)}
        action={{ label: "Search manually", onClick: () => ctx.onSearchManually(block) }} />
    )}
    {status === "pending" && !block.policy.blocked && block.source === "barcode" && isBarcode(block.draft) && (
      <BarcodeDraftEditor draft={{ response: block.draft, slot: slotOf(block), saving: busy, error }}
        projection={projection} onSearchManually={onSearch} onDismiss={dismiss}
        onCommit={(e) => runCommit(() => (ctx.commitBarcode
          ? ctx.commitBarcode(block, e) : commitBarcode(block, e, ctx.tz, ctx.messageCreatedAt)))} />
    )}
    {status === "pending" && block.source === "capture" && isCapture(block.draft) && (
      <CaptureDraftEditor
        draft={{ proposal: block.draft, portions, revisions, alternativeRevisions,
          slot: slotOf(block), saving: busy, message: error, blockedItemIds: block.policy.blockedItemIds }}
        projection={projection} onSearchManually={onSearch} onDismiss={dismiss}
        onRerunAsLabel={block.method === "photo" ? () => ctx.rerunAsLabel(block) : undefined}
        onCommit={(e) => runCommit(() => (ctx.commitCapture
          ? ctx.commitCapture(block, e) : commitCapture(block, e, ctx.tz, ctx.messageCreatedAt)))} />
    )}
  </div></div>;
}
