import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { isCommitting } from "@/lib/log/live-commits";
import { hasQueuedOp } from "@/lib/log/queued-ops";
import { getRow, mutateRowWithOp, type OutboxOp, type RowWrite } from "@/lib/sync/idb";
import { isDeleted } from "@/lib/log/pending";
import { announceQueued } from "@/lib/sync/outbox";
import type { SyncOp } from "@/lib/sync/types";
import { getDay } from "@/lib/store";
import { parseGroupRow, readOpenDuplicateGroups, type DuplicateGroupRow, type OpenDuplicateGroup } from "./read";

export type DecisionOutcome = "queued" | "already_decided" | "missing";
type Decision = { state: "dismissed" } | { state: "merged"; survivorId: string } | { state: "open" };
class NotWritten extends Error { constructor(readonly outcome: Exclude<DecisionOutcome, "queued">) { super(outcome); } }

const pendingFor = (ops: readonly OutboxOp[], groupId: string) =>
  ops.filter((op) => op.entity === "duplicate_groups" && op.entity_id === groupId).length;
const payloadFor = (g: DuplicateGroupRow, d: Decision, nowIso: string) => ({
  id: g.id, local_date: g.localDate, fingerprint: g.fingerprint, slot: g.slot, state: d.state,
  merged_into_entry_id: d.state === "merged" ? d.survivorId : null, decided_at: d.state === "open" ? null : nowIso,
});

async function writeDecision(h: AccountHandle, groupId: string, from: DuplicateGroupRow["state"], decision: Decision, now: number): Promise<DecisionOutcome> {
  const nowIso = new Date(now).toISOString();
  try {
    await mutateRowWithOp(h, "duplicate_groups", groupId, (current, reads): RowWrite<null> => {
      const group = current ? parseGroupRow(current) : null;
      if (!group) throw new NotWritten("missing");
      if (group.state !== from) throw new NotWritten("already_decided");
      const payload = payloadFor(group, decision, nowIso);
      const op: SyncOp = { op_id: crypto.randomUUID(), entity: "duplicate_groups", entity_id: groupId, kind: "update", base_rev: group.rev + pendingFor(reads.ops, groupId), payload, client_ts: nowIso };
      return { row: { ...current, ...payload }, op, result: null };
    }, now);
  } catch (e) { if (e instanceof NotWritten) return e.outcome; throw e; }
  announceQueued();
  return "queued";
}

export const keepBoth = (h: AccountHandle, groupId: string, now = Date.now()) => writeDecision(h, groupId, "open", { state: "dismissed" }, now);
export const undoKeepBoth = (h: AccountHandle, groupId: string, now = Date.now()) => writeDecision(h, groupId, "dismissed", { state: "open" }, now);

const merging = new Set<string>();
export const MERGE_UNDO_MS = 6_000;
export const MERGE_PENDING_EVENT = "duplicates:merge-pending";
const held = new Map<string, { h: AccountHandle; open: OpenDuplicateGroup; timer: ReturnType<typeof setTimeout> }>();
let flushOnLeave = false;
const heldKey = (h: AccountHandle, id: string) => `${h.userId}:${id}`;
const announceHeld = () => globalThis.dispatchEvent?.(new Event(MERGE_PENDING_EVENT));
const popHeld = (key: string) => { const e = held.get(key); if (e) { clearTimeout(e.timer); held.delete(key); } return e; };
export const isMergeHeld = (h: AccountHandle, groupId: string) => held.has(heldKey(h, groupId));

async function runHeld(key: string): Promise<DecisionOutcome | null> {
  const entry = popHeld(key);
  if (!entry) return null;
  try { return await mergeGroup(entry.h, entry.open); }
  catch (e) { console.warn("duplicate merge did not run", e); return null; }
  finally { announceHeld(); }
}
export const flushHeldMerges = async () => { await Promise.all([...held.keys()].map(runHeld)); };

export function scheduleMerge(h: AccountHandle, open: OpenDuplicateGroup, delayMs = MERGE_UNDO_MS): { undo: () => boolean } {
  assertCurrent(h);
  const key = heldKey(h, open.group.id);
  if (!held.has(key)) {
    held.set(key, { h, open, timer: setTimeout(() => { void runHeld(key); }, delayMs) });
    if (!flushOnLeave) { flushOnLeave = true; globalThis.addEventListener?.("pagehide", () => { void flushHeldMerges(); }); }
    announceHeld();
  }
  return { undo: () => { if (!popHeld(key)) return false; announceHeld(); return true; } };
}

export async function mergeGroup(h: AccountHandle, open: OpenDuplicateGroup, now = Date.now()): Promise<DecisionOutcome> {
  const { group, members } = open;
  if (members.length < 2) return "missing";
  const key = heldKey(h, group.id);
  if (merging.has(key)) return "already_decided";
  merging.add(key);
  try {
    const mirror = parseGroupRow(((await getRow(h, "duplicate_groups", group.id)) ?? {}) as Record<string, unknown>);
    if (!mirror) return "missing";
    if (mirror.state !== "open") return "already_decided";
    const left = members.map((m) => m.entryId);
    let owed = false;
    // The tap can be seconds old and each delete waits on the server, so read again before every one. If the copies are no
    // longer exactly the ones on the card (removed, edited, being saved, a new one), stop: the group stays open and the card returns.
    while (left.length > 1) {
      const saving = (await Promise.all(left.map((id) => isCommitting(id)))).includes(true);
      const fresh = (await readOpenDuplicateGroups(h, group.localDate, getDay(group.localDate)?.extras ?? [])).find((g) => g.group.id === group.id);
      assertCurrent(h);
      if (saving || fresh?.members.map((m) => m.entryId).join() !== left.join()) return "missing";
      // Delete only the revision that was on the card: a change that waits to be sent, or one from another phone, keeps the copy.
      const copy = left.pop()!, rev = members[left.length].rev;
      if (typeof rev !== "number" || (await hasQueuedOp(h, copy)) !== false) return "missing";
      assertCurrent(h);
      if ((await forgetLoggedEntry(group.localDate, copy, h, { expectRev: rev })) === "conflict") return "missing";
      owed ||= await isDeleted(h, copy);
    }
    // A delete that still waits for signal can be refused: the group stays open (hidden with one entry) so the card can return.
    if (owed) return "queued";
    return await writeDecision(h, group.id, "open", { state: "merged", survivorId: left[0] }, now);
  } finally { merging.delete(key); }
}
