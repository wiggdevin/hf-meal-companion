"use client";
/** Plan-panel photo/text logging through the shared capture pipeline (propose -> review -> commit). */
import { applyEdits, captureMedia, captureText, commitDraft, type CaptureContext, type CaptureOutcome, type DraftEdits, type UploadFailure } from "@/lib/capture-client";
import { DUPLICATE_NO_DRAFT } from "@/lib/capture/drafts";
import type { ProposeResponse } from "@/lib/capture/types";
import { AccountChanged, assertCurrent, isCurrent, type AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/log-client";
import { savedFrom } from "@/lib/log/outcome";
import { mark, type TimingRun } from "@/lib/timing";
import type { SlotId } from "@/lib/types";

export type PanelLogResult = { ok: true; date: string } | { ok: false; message: string };
export type PanelDay = { date: string; time: string };
type Filing = Pick<CaptureContext, "localDate" | "tz"> & { eatenAt: Date };
export type PanelDraft = { draft: ProposeResponse; run?: TimingRun; slot: SlotId; at: Filing };
export type PanelProposal = { ok: true; pending: PanelDraft } | { ok: false; message: string };

const NOTHING_MATCHED = "I couldn’t match that to foods. Try “Log what you ate”.";

/** The panel holds no earlier draft to show again. */
const refusal = (o: UploadFailure) => o.kind !== "duplicate" ? o.message
  : o.entryId ? `${o.message} To log it again, use “Log what you ate”.` : DUPLICATE_NO_DRAFT;

export function filing(viewed?: PanelDay, now = new Date()): Filing {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  if (!viewed || !/^\d{4}-\d{2}-\d{2}$/.test(viewed.date) || viewed.date >= today) return { localDate: today, tz, eatenAt: now };
  return { localDate: viewed.date, tz, eatenAt: new Date(`${viewed.date}T${/^\d{2}:\d{2}$/.test(viewed.time) ? viewed.time : "12:00"}:00`) };
}

export function panelEdits(items: { seq: number; grams: number; foodRefId: string | null }[], factor: number): DraftEdits {
  const edits: DraftEdits = {};
  for (const item of items) {
    if (item.foodRefId === null) edits[item.seq] = { removed: true };
    else if (factor !== 1) edits[item.seq] = { grams: Math.max(1, Math.round(item.grams * factor)) };
  }
  return edits;
}

export function scaleDraft(draft: ProposeResponse, factor: number): ProposeResponse {
  if (factor === 1) return draft;
  const scaled = (grams: number) => Math.max(1, Math.round(grams * factor));
  const edits: DraftEdits = Object.fromEntries(draft.items.map((item) => [item.seq, { grams: scaled(item.grams) }]));
  return {
    ...draft,
    items: applyEdits(draft.items, edits).map(({ removed: _r, wasEdited: _e, ...item }) => ({
      ...item, alternatives: (item.alternatives ?? []).map((a) => (a.grams === undefined ? a : { ...a, grams: scaled(a.grams) })),
    })),
  };
}

const blockedMsg = (items: { policy: { verdict: string }; label: string }[], suffix: string) => {
  const blocked = items.filter((i) => i.policy.verdict === "blocked").map((i) => i.label);
  return blocked.length ? `Not logged: ${blocked.slice(0, 3).join(", ")} is off your rules. ${suffix}` : null;
};

async function runCommit(h: AccountHandle, draft: ProposeResponse, edits: DraftEdits, slot: SlotId, at: Filing, run?: TimingRun): Promise<PanelLogResult> {
  assertCurrent(h);
  const result = await commitDraft(draft, edits, { entryId: crypto.randomUUID(), eatenAt: at.eatenAt, tz: at.tz, slot, run, account: h });
  if (!isCurrent(h)) throw new AccountChanged();
  const saved = savedFrom(result);
  return saved.ok ? { ok: true, date: localDateOf(at.eatenAt) } : saved;
}

async function proposeWith(h: AccountHandle, slot: SlotId, factor: number, viewed: PanelDay | undefined, run: (ctx: CaptureContext) => Promise<CaptureOutcome>): Promise<PanelProposal> {
  const at = filing(viewed);
  const outcome = await run({ localDate: at.localDate, tz: at.tz, slot, account: h });
  if (!isCurrent(h)) throw new AccountChanged();
  if (outcome.kind !== "draft") return { ok: false, message: refusal(outcome) };
  if (!outcome.draft.items.length) return { ok: false, message: "I couldn’t find any food in that. Try other words or a photo." };
  // End the propose timing span when review opens so user think-time isn't billed to propose.
  if (outcome.run) mark(outcome.run.path, "confirm-shown", outcome.run);
  return { ok: true, pending: { draft: scaleDraft(outcome.draft, factor), run: outcome.run, slot, at } };
}

async function logWith(h: AccountHandle, slot: SlotId, factor: number, viewed: PanelDay | undefined, run: (ctx: CaptureContext) => Promise<CaptureOutcome>): Promise<PanelLogResult> {
  const at = filing(viewed);
  const outcome = await run({ localDate: at.localDate, tz: at.tz, slot, account: h });
  if (outcome.kind !== "draft") return { ok: false, message: refusal(outcome) };
  const kept = outcome.draft.items.filter((i) => i.foodRefId !== null);
  if (!kept.length) return { ok: false, message: NOTHING_MATCHED };
  const blocked = blockedMsg(kept, "Use “Log what you ate” to change it.");
  return blocked ? { ok: false, message: blocked } : runCommit(h, outcome.draft, panelEdits(outcome.draft.items, factor), slot, at, outcome.run);
}

export const proposePlate = (h: AccountHandle, image: Blob, slot: SlotId, factor: number, viewed?: PanelDay) => proposeWith(h, slot, factor, viewed, (ctx) => captureMedia("photo", image, ctx));
export const proposeDescribed = (h: AccountHandle, text: string, slot: SlotId, viewed?: PanelDay) => proposeWith(h, slot, 1, viewed, (ctx) => captureText(text, ctx));
export const logPlatePhoto = (h: AccountHandle, image: Blob, slot: SlotId, factor: number, viewed?: PanelDay) => logWith(h, slot, factor, viewed, (ctx) => captureMedia("photo", image, ctx));
export const logDescribed = (h: AccountHandle, text: string, slot: SlotId, viewed?: PanelDay) => logWith(h, slot, 1, viewed, (ctx) => captureText(text, ctx));

export async function commitPanelDraft(h: AccountHandle, pending: PanelDraft, edits: DraftEdits): Promise<PanelLogResult> {
  const kept = applyEdits(pending.draft.items, edits).filter((i) => !i.removed);
  const blocked = blockedMsg(kept, "Remove it to log the rest.");
  if (blocked) return { ok: false, message: blocked };
  return kept.some((i) => i.foodRefId !== null) ? runCommit(h, pending.draft, edits, pending.slot, pending.at, pending.run) : { ok: false, message: NOTHING_MATCHED };
}
