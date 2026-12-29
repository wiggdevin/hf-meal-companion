/** Browser side of capture: propose text, sign/upload/propose media, and commit drafts. */
import { isDeadline } from "@/lib/fetch-with-deadline";
import { jsonInit } from "@/lib/client-http";
import { putSignedUpload } from "@/lib/capture/upload";
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { beginRun, discardRun, mark, markMs, type TimingPath, type TimingRun, type TimingStep } from "@/lib/timing";
import type { CaptureMethod } from "@/lib/capture/flags";
import type { DraftItem, ProposeRequest, ProposeResponse, SignRequest, SignResponse } from "@/lib/capture/types";
import { buildCommitRequest } from "@/lib/log-client";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import type { LogCommitRequest } from "@/lib/log/contract";
import type { SanityAnnotation } from "@/lib/log/sanity-types";
import type { SlotId } from "@/lib/types";
import { draftCard } from "@/lib/capture/draft-card";
import { LABEL_FOOD_PLACEHOLDER_REF, labelFoodBody, labelItemSeq } from "@/lib/capture/label-food";
export const PROPOSE_URL = "/api/log/propose", SIGN_URL = "/api/media/sign";
export const UPLOAD_FAILED = "The upload did not finish. Try again.";
export { AUDIO_MIME_TYPES, CAPTURE_LABELS, LOW_CONFIDENCE, SHORT_CAPTURE_LABELS, captureActions, captureMetaFrom,
  captureOverlayProps, pickAudioMimeType, policyCopy, slotForNow, spendNote } from "@/lib/capture/presentation";
export type { CaptureAction, CaptureMeta } from "@/lib/capture/presentation";
export type CaptureContext = { localDate: string; tz: string; slot: SlotId; fetchFn?: typeof fetch; account?: AccountHandle; onStep?: (step: TimingStep) => void };
export type CaptureOutcome =
  | { kind: "draft"; draft: ProposeResponse; run?: TimingRun } | { kind: "empty"; message: string }
  | { kind: "duplicate"; message: string } | { kind: "error"; status: number; message: string };
export type UploadFailure = Exclude<CaptureOutcome, { kind: "draft" }>;
export type MediaMethod = Exclude<CaptureMethod, "text">;
export type SignedUpload = { kind: "uploaded"; path: string } | { kind: "failed"; outcome: UploadFailure };
export type DraftEdit = {
  grams?: number; qty?: number; unit?: string; portionId?: number | null;
  foodRefId?: string; catalogFoodRevisionId?: number | null; label?: string; removed?: boolean;
};
export type DraftEdits = Record<number, DraftEdit>;
export type EditedItem = DraftItem & { removed: boolean; wasEdited: boolean };
export type CommitContext = {
  entryId?: string; eatenAt?: Date; tz: string; slot: SlotId; note?: string; title?: string; labelName?: string;
  thumbnailPath?: string | null; saveLabelAsFood?: boolean; fetchImpl?: typeof fetch; account?: AccountHandle; run?: TimingRun;
};
const FALLBACK = "Capture did not answer. Try search.";
const ERROR_COPY: Record<string, string> = {
  unauthorized: "Sign in again, then try once more.", media_not_owned: "That upload is not on this account.",
  too_large: "That file is too big. Try a shorter clip or one photo.", unsupported_media: "That file type does not work here.",
  schema_invalid: "Nothing came back to check.", rate_limited: "Too many tries. Give it a minute.", spend_cap: "Daily capture limit reached",
  provider_unavailable: "Capture is resting, try search", duplicate_request: "You just sent this. Here it is again.",
  not_found: "That way of logging is off right now.", method_disabled: "That way of logging is off right now.",
};
const MEDIA_KIND: Record<MediaMethod, SignRequest["kind"]> = { voice: "audio", label: "image", photo: "image" };
const timedOut = (): UploadFailure => ({ kind: "error", status: 0, message: ERROR_COPY.provider_unavailable });
const pathFor = (method: CaptureMethod): TimingPath => method;
export function mapCaptureError(status: number, error: string): UploadFailure {
  if (status === 422) return { kind: "empty", message: ERROR_COPY.schema_invalid };
  if (status === 409) return { kind: "duplicate", message: ERROR_COPY.duplicate_request };
  if (status === 503) return { kind: "error", status, message: ERROR_COPY.provider_unavailable };
  return { kind: "error", status, message: ERROR_COPY[error] ?? FALLBACK };
}
async function errorFrom(h: AccountHandle, res: Response): Promise<UploadFailure> {
  let body: { error?: string } = {};
  try { body = await accountJson<{ error?: string }>(h, res); }
  catch (e) { rethrowAccountChanged(e); if (isDeadline(e)) return timedOut(); }
  return mapCaptureError(res.status, body.error ?? "");
}
async function propose(h: AccountHandle, req: ProposeRequest, fetchFn: typeof fetch, onStep?: (step: TimingStep) => void, opened?: TimingRun): Promise<CaptureOutcome> {
  const path = pathFor(req.method), run = opened ?? beginRun(path);
  mark(path, "propose", run); onStep?.("propose");
  try {
    const res = await accountFetch(h, PROPOSE_URL, jsonInit("POST", req, { headers: { accept: "application/json" } }), { budget: "propose", fetchImpl: fetchFn });
    if (!res.ok) { discardRun(path, run); return errorFrom(h, res); }
    const draft = await accountJson<ProposeResponse>(h, res);
    if (draft.timings) { markMs(path, "model", draft.timings.model, run); markMs(path, "ground", draft.timings.ground, run); }
    return { kind: "draft", draft, run };
  } catch (e) {
    discardRun(path, run); rethrowAccountChanged(e);
    return isDeadline(e) ? timedOut() : { kind: "error", status: 0, message: FALLBACK };
  }
}
export async function captureText(text: string, ctx: CaptureContext): Promise<CaptureOutcome> {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "error", status: 0, message: "Type what you ate first." };
  return propose(ctx.account ?? accountHandle(), { method: "text", localDate: ctx.localDate, tz: ctx.tz, slot: ctx.slot, text: trimmed }, ctx.fetchFn ?? fetch, ctx.onStep);
}
/** Shared sign+PUT uploader for capture and coach voice dictation. */
export async function signAndUpload(
  kind: SignRequest["kind"], blob: Blob, fetchFn: typeof fetch,
  hooks: { beforeSign?: () => void; beforeUpload?: () => void; signal?: AbortSignal; account?: AccountHandle } = {},
): Promise<SignedUpload> {
  const h = hooks.account ?? accountHandle();
  hooks.beforeSign?.();
  let signed: SignResponse;
  try {
    const res = await accountFetch(h, SIGN_URL, jsonInit("POST", { kind, contentType: blob.type, bytes: blob.size } satisfies SignRequest,
      { headers: { accept: "application/json" }, ...(hooks.signal ? { signal: hooks.signal } : {}) }), { budget: "sign", fetchImpl: fetchFn });
    if (!res.ok) return { kind: "failed", outcome: await errorFrom(h, res) };
    signed = await accountJson<SignResponse>(h, res);
  } catch (e) {
    rethrowAccountChanged(e);
    return { kind: "failed", outcome: isDeadline(e) ? timedOut() : { kind: "error", status: 0, message: FALLBACK } };
  }
  hooks.beforeUpload?.();
  const put = await putSignedUpload(signed.uploadUrl, blob, fetchFn, hooks.signal);
  return put !== null ? { kind: "failed", outcome: { kind: "error", status: put, message: UPLOAD_FAILED } } : { kind: "uploaded", path: signed.path };
}
export async function captureMedia(kind: MediaMethod, blob: Blob, ctx: CaptureContext): Promise<CaptureOutcome> {
  const fetchFn = ctx.fetchFn ?? fetch, h = ctx.account ?? accountHandle(), path = pathFor(kind), run = beginRun(path);
  const uploaded = await signAndUpload(MEDIA_KIND[kind], blob, fetchFn, {
    account: h, beforeSign: () => { mark(path, "sign", run); ctx.onStep?.("sign"); }, beforeUpload: () => { mark(path, "upload", run); ctx.onStep?.("upload"); },
  });
  if (uploaded.kind === "failed") { discardRun(path, run); return uploaded.outcome; }
  return propose(h, { method: kind, localDate: ctx.localDate, tz: ctx.tz, slot: ctx.slot, mediaPath: uploaded.path }, fetchFn, ctx.onStep, run);
}
export const applyEdits = (items: DraftItem[], edits: DraftEdits): EditedItem[] => items.map((item) => {
  const edit = edits[item.seq] ?? {};
  const swapped = edit.foodRefId !== undefined && edit.foodRefId !== item.foodRefId;
  const chosen = swapped ? item.alternatives.find((alt) => alt.foodRefId === edit.foodRefId) : undefined;
  const swapGrams = edit.grams === undefined ? chosen?.grams : undefined;
  const grams = edit.grams ?? swapGrams ?? item.grams, changed = grams !== item.grams || swapped;
  const { sanity } = item as DraftItem & { sanity?: SanityAnnotation };
  // A size notice stays only while it still holds. No kcal is known here, so a kcal one stays on any grams edit.
  const stale = changed && sanity ? { sanity: { ...sanity, warnings: sanity.warnings.filter((w) => w.kind !== "portion"
    || (w.level === "tiny" ? grams < 2 : w.level === "implausible" ? grams >= 2000 || (!swapped && w.message.includes("kcal"))
      : !swapped && (w.level.endsWith("large") ? grams >= Math.min(item.grams, 2000) : grams <= item.grams))) } } : {};
  return {
    ...item, ...stale, label: edit.label ?? item.label, foodRefId: edit.foodRefId ?? item.foodRefId,
    catalogFoodRevisionId: swapped ? (edit.catalogFoodRevisionId ?? null) : (edit.catalogFoodRevisionId ?? item.catalogFoodRevisionId),
    grams, qty: swapGrams !== undefined ? grams : edit.qty ?? (changed ? grams : item.qty),
    unit: edit.unit ?? (changed ? "g" : item.unit),
    portionId: edit.portionId !== undefined ? edit.portionId : (changed ? null : item.portionId),
    policy: swapped ? (chosen?.policy ?? { verdict: "unverified" as const }) : item.policy,
    removed: edit.removed === true, wasEdited: changed,
  };
});
export const swapEdit = (item: EditedItem, alt: DraftItem["alternatives"][number]): DraftEdit => ({
  foodRefId: alt.foodRefId, label: alt.label, catalogFoodRevisionId: alt.catalogFoodRevisionId ?? null,
  qty: undefined, unit: undefined, portionId: undefined, ...(item.portionId !== null ? { grams: undefined } : {}),
});
export const keptItems = (items: EditedItem[]): EditedItem[] => items.filter((item) => !item.removed);
export const canSave = (items: EditedItem[], labelSeq: number | null = null): boolean => {
  const kept = keptItems(items);
  return kept.length > 0 && kept.every((item) => item.foodRefId !== null || item.seq === labelSeq);
};
export async function commitDraft(draft: ProposeResponse, edits: DraftEdits, ctx: CommitContext): Promise<CommitResult> {
  const applied = applyEdits(draft.items, edits), labelSeq = labelItemSeq(draft, edits, ctx.saveLabelAsFood);
  if (!canSave(applied, labelSeq)) return { status: "invalid", issues: [{ path: "items", message: "nothing to save" }] };
  const kept = keptItems(applied), entryId = ctx.entryId ?? crypto.randomUUID(), eatenAt = ctx.eatenAt ?? new Date();
  const itemIds = kept.map(() => crypto.randomUUID());
  const base = buildCommitRequest({
    entryId, eatenAt, tz: ctx.tz, slot: ctx.slot, note: ctx.note, title: ctx.title,
    items: kept.map((item, i) => item.seq === labelSeq ? {
      id: itemIds[i], foodRefId: LABEL_FOOD_PLACEHOLDER_REF, revision: { revision_id: null },
      grams: item.grams, qty: item.grams, unit: "g", portionId: null, wasEdited: item.wasEdited, confidence: item.confidence,
    } : {
      id: itemIds[i], foodRefId: item.foodRefId as string, revision: { revision_id: item.catalogFoodRevisionId },
      grams: item.grams, qty: item.qty, unit: item.unit, portionId: item.portionId, wasEdited: item.wasEdited, confidence: item.confidence,
    }),
  });
  const req: LogCommitRequest = { ...base, method: draft.method, draft_id: draft.draftId };
  if (labelSeq !== null && draft.labelFood) {
    req.save_label_as_food = true;
    const body = labelFoodBody(draft.labelFood), name = ctx.labelName?.trim().slice(0, 160);
    req.label_food = name ? { ...body, name } : body;
  }
  if (draft.method === "photo" && ctx.thumbnailPath) req.thumbnail_path = ctx.thumbnailPath;
  return commitLogEntry(req, {
    fetchImpl: ctx.fetchImpl, timingPath: pathFor(draft.method), run: ctx.run,
    ...(ctx.account ? { account: ctx.account } : {}),
    optimistic: {
      date: base.local_date,
      entry: draftCard(draft, kept, entryId, itemIds, eatenAt, ctx.note, labelSeq, base.title ?? (labelSeq !== null ? req.label_food?.name : undefined)),
    },
  });
}
