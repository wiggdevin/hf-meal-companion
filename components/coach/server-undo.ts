import type { CoachAction } from "@/lib/coach/actions";
import { cardFor } from "@/lib/coach/actions/cards";
import type { ChatAction, ChatMessage } from "@/lib/coach/chat-state";
import type { CoachUndoView } from "@/lib/coach/undo-client";
import { readStoredTasteChips } from "@/components/coach/taste-chips-storage";
import type { AccountHandle } from "@/lib/device/account";
export type ServerUndoProgress = Record<string, { status: "undoing" | "undone" | "failed"; reason?: string; already?: true }>;
export const serverCanUndo = (r: CoachUndoView | undefined) => !!r && (r.serverUndoable || r.phoneUndoable === true) && !r.expired && r.undoneAt === null;
/** What the change was, from the action that its answer carries under the same id. The record itself does not say it. */
function whatOf(rec: CoachUndoView, msg: ChatMessage | undefined): { what?: string } {
  if (rec.card.type !== "generic") return {};
  const issued = (msg as { actions?: CoachAction[] } | undefined)?.actions?.find((a) => a.actionId === rec.actionId && a.kind === rec.kind);
  const what = issued && cardFor(issued.kind)?.title(issued);
  return what ? { what } : {};
}
export const placementOf = (r: CoachUndoView) => (r.card.type === "receipt" ? r.card.messageId : r.messageId);
function locallyResolvedTaste(account: AccountHandle | null, msg: ChatMessage | undefined, actionId: string): boolean {
  const proposalId = (msg as { tasteChips?: { id?: unknown } } | undefined)?.tasteChips?.id;
  if (typeof proposalId !== "string") return false;
  const stored = readStoredTasteChips(account, proposalId);
  return stored !== null && stored.status !== "pending" && stored.actionId === actionId;
}
/** Merge local action ledger with server-held undo records (deduped, oldest first). */
export function withServerUndos(
  messages: readonly ChatMessage[], actions: readonly ChatAction[],
  records: readonly CoachUndoView[], progress: ServerUndoProgress, account: AccountHandle | null = null,
): ChatAction[] {
  if (!records.length) return [...actions];
  const byAction = new Map(records.map((r) => [r.actionId, r])), shown = new Set(actions.map((e) => e.action.actionId));
  const merged = actions.map((entry): ChatAction => {
    const rec = byAction.get(entry.action.actionId);
    if (entry.status === "proposed" && rec) {
      const { reason: _r, ...rest } = entry;
      return { ...rest, status: rec.undoneAt ? "undone" : "applied",
        ...(serverCanUndo(rec) && !rec.undoneAt ? { serverUndoable: true } : {}) };
    }
    if (entry.status === "pending" || entry.status === "undone" || !rec?.undoneAt) return entry;
    const { token: _t, reason: _r, ...rest } = entry;
    return { ...rest, status: "undone" };
  });
  const loaded = new Map(messages.map((m) => [m.id, m]));
  for (const rec of [...records].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const messageId = placementOf(rec), msg = messageId === null ? undefined : loaded.get(messageId);
    if (shown.has(rec.actionId) || (messageId !== null && !msg)) continue;
    if (rec.card.type === "taste" && locallyResolvedTaste(account, msg, rec.actionId)) continue;
    shown.add(rec.actionId);
    const own = progress[rec.actionId];
    merged.push({
      action: { kind: rec.kind, actionId: rec.actionId, flagged: [] } as unknown as CoachAction, messageId,
      server: { card: rec.card, createdAt: rec.createdAt, ...whatOf(rec, msg) }, status: own?.status ?? (rec.undoneAt ? "undone" : "applied"),
      ...(own?.reason ? { reason: own.reason } : {}), ...(own?.already ? { already: true } : {}),
      ...(serverCanUndo(rec) && own?.status !== "undone" ? { serverUndoable: true } : {}),
    });
  }
  return merged;
}
