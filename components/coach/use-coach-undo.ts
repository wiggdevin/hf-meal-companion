"use client";
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject } from "react";
import { undoCoachAction, UNDO_TIMEOUT_REASON } from "@/lib/coach/apply-client";
import { listCoachUndos, type CoachUndoView } from "@/lib/coach/undo-client";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { undoTasteChips } from "@/lib/profile/taste-confirm-client";
import type { ChatAction, ChatEvent, ChatMessage } from "@/lib/coach/chat-state";
import { withServerUndos, type ServerUndoProgress } from "@/components/coach/server-undo";
type Progress = ServerUndoProgress[string];
export function useCoachUndo({ account, threadId, ready, reloadKey, alive, dispatch, messages, actions }: {
  account: AccountHandle | null; threadId: string | null; ready: boolean; reloadKey: unknown;
  alive: RefObject<boolean>; dispatch: Dispatch<ChatEvent>;
  messages: readonly ChatMessage[]; actions: readonly ChatAction[];
}) {
  const inFlight = useRef(new Set<string>());
  const [records, setRecords] = useState<CoachUndoView[]>([]), [progress, setProgress] = useState<ServerUndoProgress>({});
  const report = useCallback((id: string, next: Progress) => {
    if (alive.current) setProgress((all) => ({ ...all, [id]: next }));
  }, [alive]);
  useEffect(() => {
    if (!ready || !threadId || !account || !isCurrent(account)) return;
    let current = true;
    void listCoachUndos(account, { threadId }).then((n) => { if (current) { setRecords(n); setProgress({}); } })
      .catch(() => undefined);
    return () => { current = false; };
  }, [ready, reloadKey, threadId, account]);
  const runServer = useCallback(async (id: string, work: () => Promise<Progress>, keepWaiting = false) => {
    report(id, { status: "undoing" });
    try { report(id, await work()); } catch (err) {
      const reason = err instanceof Error ? err.message : "Undo did not save.";
      report(id, keepWaiting && reason === UNDO_TIMEOUT_REASON ? { status: "undoing", reason } : { status: "failed", reason });
    }
  }, [report]);
  const undo = useCallback(async (entry: ChatAction) => {
    const id = entry.action.actionId;
    if (inFlight.current.has(id) || (!entry.token && !entry.serverUndoable)) return;
    inFlight.current.add(id);
    try {
      if (entry.token) {
        dispatch({ type: "action_undo_started", actionId: id });
        try {
          const out = await undoCoachAction(id, entry.token, {
            owner: account?.userId ?? null, fastPath: entry.fastPath,
            onSettled: (r) => alive.current && dispatch(r.status === "undone"
              ? { type: "action_undone", actionId: id, already: r.already, note: r.note }
              : { type: "action_failed", actionId: id, reason: r.reason }),
          });
          if (alive.current) dispatch({ type: "action_undone", actionId: id, already: out?.already, note: out?.note });
        } catch (err) {
          if (!alive.current) return;
          const reason = err instanceof Error ? err.message : "Undo did not save.";
          dispatch(reason === UNDO_TIMEOUT_REASON ? { type: "action_undo_waiting", actionId: id }
            : { type: "action_failed", actionId: id, reason });
        }
      } else if (entry.server?.card.type === "taste") {
        await runServer(id, async () => {
          if (!account) return { status: "failed", reason: "No account is signed in." };
          const out = await undoTasteChips(id, { account });
          if (!out.ok) {
            return { status: "failed", reason: out.reason === "offline" ? "No connection. Try again." : out.message };
          }
          if (out.result.status === "already_undone") return { status: "undone", already: true };
          return !out.result.removed.dislikes.length && !out.result.removed.cuisines.length
            ? { status: "undone", reason: "Those had already changed in your settings, so Undo made no change." }
            : { status: "undone" };
        });
      } else {
        await runServer(id, async () => {
          const out = await undoCoachAction(id, null, {
            owner: account?.userId ?? null,
            onSettled: (r) => report(id, r.status === "undone"
              ? { status: "undone", reason: r.note, ...(r.already ? { already: true } : {}) } : { status: "failed", reason: r.reason }),
          });
          return { status: "undone", reason: out?.note, ...(out?.already ? { already: true } : {}) };
        }, true);
      }
    } finally { inFlight.current.delete(id); }
  }, [account, alive, dispatch, report, runServer]);
  return { undo, shown: withServerUndos(messages, actions, records, progress, account) };
}
