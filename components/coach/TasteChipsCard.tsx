"use client";
import { useEffect, useState } from "react";
import Button, { type ButtonStatus } from "@/components/ui/Button";
import Notice, { type NoticeTone } from "@/components/ui/Notice";
import { readStoredTasteChips, writeStoredTasteChips, type AppliedNoop, type StoredTasteChips,
  type UndoneNoop } from "@/components/coach/taste-chips-storage";
import { confirmHaptic } from "@/lib/haptics";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import { coachConfirmRequest, type TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { loadStore } from "@/lib/store";
import { savedTasteKeys } from "@/lib/sync/user-settings";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { confirmTasteChips, newTasteActionId, undoTasteChips, type TasteWriteOutcome } from "@/lib/profile/taste-confirm-client";
import type { TasteConfirmResult, TasteUndoResult } from "@/lib/profile/taste-confirm";
type Picks = { dislikes: string[]; cuisines: string[] };
type CardStatus = "idle" | "confirming" | "applied" | "undoing" | "undone";
export type ConfirmFn = typeof confirmTasteChips;
export type UndoFn = typeof undoTasteChips;
const EMPTY_PICKS: Picks = { dislikes: [], cuisines: [] };
const toKey = (p: "d" | "c", k: string) => `${p}:${k}`;
const keySet = (k: Picks) => new Set([...k.dislikes.map((x) => toKey("d", x)), ...k.cuisines.map((x) => toKey("c", x))]);
const sameArr = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const samePicks = (a: Picks, b: Picks) => sameArr(a.dislikes, b.dislikes) && sameArr(a.cuisines, b.cuisines);
const count = (k: Picks) => k.dislikes.length + k.cuisines.length;
const mergeKeys = (a: Picks, b: Picks): Picks =>
  ({ dislikes: [...new Set([...a.dislikes, ...b.dislikes])], cuisines: [...new Set([...a.cuisines, ...b.cuisines])] });
const proposalKeys = (c: TasteChipsProposal): Picks => ({ dislikes: c.dislikes.map((x) => x.key), cuisines: c.cuisines.map((x) => x.key) });
const savedPicks = () => { try { return keySet(savedTasteKeys(loadStore().settings)); } catch { return null; } };
const TITLE: Record<string, string> = {
  present: "Already in your taste preferences", capped: "Could not add — your taste preferences are full",
  mixed: "Some were already saved; others couldn't fit", repeat: "Already undone", gone: "Nothing to undo",
};
function cardTitle(s: CardStatus, allSaved: boolean, changed: boolean, noop: AppliedNoop | UndoneNoop | false) {
  if (allSaved) return TITLE.present;
  if (changed) return "No longer in your taste preferences";
  if (s === "applied") return noop ? TITLE[noop] : "Added to your taste preferences";
  return s === "undone" ? (noop ? TITLE[noop] : "Removed from your taste preferences") : "Want these in your taste preferences?";
}
async function callWrite<T>(fn: () => Promise<TasteWriteOutcome<T>>, fallback: string): Promise<TasteWriteOutcome<T> | null> {
  try { return await fn(); } catch (err) {
    return err instanceof AccountChanged ? null : { ok: false, reason: "retry", message: fallback };
  }
}
export default function TasteChipsCard({ card, messageId, confirm = confirmTasteChips, undo = undoTasteChips }: {
  card: TasteChipsProposal; messageId: string; confirm?: ConfirmFn; undo?: UndoFn;
}) {
  const account = currentAccountOrNull(), stored = readStoredTasteChips(account, card.id);
  const [picked, setPicked] = useState<Set<string>>(() => keySet(stored ?? proposalKeys(card)));
  const [pendingActionId, setPendingActionId] = useState<string | null>(stored?.actionId ?? null);
  const [attempted, setAttempted] = useState<Picks | null>(
    stored?.status === "pending" ? { dislikes: stored.dislikes, cuisines: stored.cuisines } : null);
  const [status, setStatus] = useState<CardStatus>(stored?.status === "applied" || stored?.status === "undone" ? stored.status : "idle");
  const [buttonStatus, setButtonStatus] = useState<ButtonStatus>("idle");
  const [message, setMessage] = useState<{ tone: NoticeTone; title: string } | null>(null);
  const [appliedKeys, setAppliedKeys] = useState<Picks>(
    stored && stored.status !== "pending" ? { dislikes: stored.dislikes, cuisines: stored.cuisines } : EMPTY_PICKS);
  const [noop, setNoop] = useState<AppliedNoop | UndoneNoop | false>(stored?.noop ?? false);
  const [saved, setSaved] = useState<Set<string>>(() => savedPicks() ?? new Set());
  const [seenSaved, setSeenSaved] = useState<Set<string>>(() => new Set(saved));
  function applyStored(next: StoredTasteChips | null) {
    if (!next) {
      setPendingActionId(null); setAttempted(null); setStatus("idle");
      setAppliedKeys(EMPTY_PICKS); setNoop(false); setPicked(keySet(proposalKeys(card))); return;
    }
    setPendingActionId(next.actionId);
    const keys = { dislikes: next.dislikes, cuisines: next.cuisines };
    if (next.status === "pending") { setAttempted(keys); return; }
    setAttempted(null); setStatus(next.status); setAppliedKeys(keys); setNoop(next.noop ?? false);
  }
  useEffect(() => {
    const onSynced = () => {
      const now = savedPicks();
      if (now) { setSaved(now); setSeenSaved((cur) => new Set([...cur, ...now])); }
      if (!account || status === "confirming" || status === "undoing") return;
      const latest = readStoredTasteChips(account, card.id);
      // Nothing was saved from this card yet, so the person's own picks stand.
      if (!latest && pendingActionId === null) return;
      if (latest?.actionId !== pendingActionId || latest.status !== status) applyStored(latest);
    };
    window.addEventListener(SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(SYNCED_EVENT, onSynced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, card.id, pendingActionId, status]);
  const settledIdle = status === "idle" && attempted === null, alreadySaved = (k: string) => settledIdle && saved.has(k);
  const pickedOf = (p: "d" | "c") => (p === "d" ? card.dislikes : card.cuisines)
    .filter((c) => picked.has(toKey(p, c.key)) && !alreadySaved(toKey(p, c.key))).map((c) => c.key);
  const deferIfReplaced = (expectedId: string) => {
    const latest = readStoredTasteChips(account, card.id);
    if (!latest || latest.actionId === expectedId) return false;
    setButtonStatus("idle"); applyStored(latest); return true;
  };
  const writeOutcome = (id: string, keys: Picks, next: "pending" | "applied" | "undone", n?: AppliedNoop | UndoneNoop | false) =>
    writeStoredTasteChips(account, card.id, { actionId: id, ...keys, status: next, ...(n ? { noop: n } : {}) });
  const failMsg = (o: Extract<TasteWriteOutcome<unknown>, { ok: false }>, off: string): { tone: NoticeTone; title: string } =>
    o.reason === "offline" ? { tone: "attention", title: off } : { tone: "error", title: o.message };
  async function onConfirm() {
    if (status !== "idle" || !account) return;
    const picks: Picks = { dislikes: pickedOf("d"), cuisines: pickedOf("c") }; if (!count(picks)) return;
    const actionId = pendingActionId && attempted && samePicks(attempted, picks) ? pendingActionId : newTasteActionId();
    const request = coachConfirmRequest(card, messageId, picks, actionId);
    if (!request) { setMessage({ tone: "error", title: "That pick is no longer offered here." }); return; }
    setPendingActionId(actionId); setAttempted(picks); writeOutcome(actionId, picks, "pending");
    setStatus("confirming"); setButtonStatus("pending"); setMessage(null);
    const outcome = await callWrite<TasteConfirmResult>(() => confirm(request, { account }), "Could not save. Try again.");
    if (!outcome || deferIfReplaced(actionId)) return;
    if (!outcome.ok) {
      setStatus("idle"); setButtonStatus("idle");
      setMessage(failMsg(outcome, "No connection. Tap Add again once you're back online.")); return;
    }
    if (outcome.result.undoneAt !== null) {
      const added = count(outcome.result.added) > 0, keys = added ? outcome.result.added : outcome.result.present;
      const closedNoop: UndoneNoop = added ? "repeat" : "gone";
      setAppliedKeys(keys); setButtonStatus("idle"); setStatus("undone"); setNoop(closedNoop);
      writeOutcome(actionId, keys, "undone", closedNoop);
      setMessage({ tone: "attention", title: added ? "This was already undone." : "Nothing was added, so there was nothing to undo." });
      return;
    }
    confirmHaptic(); setButtonStatus("success"); setStatus("applied");
    const none = !count(outcome.result.added);
    const appliedNoop: AppliedNoop | false = !none ? false : !count(outcome.result.capped) ? "present"
      : !count(outcome.result.present) ? "capped" : "mixed";
    const keys = none ? mergeKeys(outcome.result.present, outcome.result.capped) : outcome.result.added;
    setAppliedKeys(keys); setNoop(appliedNoop); writeOutcome(actionId, keys, "applied", appliedNoop);
  }
  async function onUndo() {
    if (status !== "applied" || noop || !pendingActionId || !account) return;
    setStatus("undoing"); setMessage(null);
    const outcome = await callWrite<TasteUndoResult>(() => undo(pendingActionId, { account }), "Could not undo. Try again.");
    if (!outcome || deferIfReplaced(pendingActionId)) return;
    if (!outcome.ok) { setStatus("applied"); setMessage(failMsg(outcome, "No connection. Try again once you're back online.")); return; }
    const undoneNoop: UndoneNoop | false = outcome.result.status === "already_undone" ? "repeat"
      : !count(outcome.result.removed) ? "gone" : false;
    setStatus("undone"); setNoop(undoneNoop); writeOutcome(pendingActionId, appliedKeys, "undone", undoneNoop);
    if (undoneNoop === "repeat") setMessage({ tone: "attention", title: "This was already undone." });
    else if (undoneNoop === "gone") setMessage({ tone: "attention",
      title: "Those had already changed in your settings, so Undo made no change." });
    else if (count(outcome.result.gone) > 0) setMessage({ tone: "attention",
      title: "Some of these had already changed in your settings, so Undo left them." });
  }
  const chips = [...card.dislikes.map((c) => ({ p: toKey("d", c.key), label: c.label })),
    ...card.cuisines.map((c) => ({ p: toKey("c", c.key), label: c.label }))];
  const appliedSet = keySet(appliedKeys), allSaved = settledIdle && chips.length > 0 && chips.every((c) => saved.has(c.p));
  const changed = status === "applied" && !noop && appliedSet.size > 0 && [...appliedSet].every((k) => seenSaved.has(k) && !saved.has(k));
  const toggle = (k: string) => {
    if (status !== "idle" || alreadySaved(k)) return;
    setPicked((cur) => { const n = new Set(cur); if (n.has(k)) n.delete(k); else n.add(k); return n; }); setMessage(null);
  };
  return <section aria-label="Suggested taste preferences" className="shell mx-3">
    <div className="surface card-sm card-ivory flex flex-col">
      <h3 className="m-0 text-caption font-semibold text-charcoal">{cardTitle(status, allSaved, changed, noop)}</h3>
      {changed && <p className="m-0 text-tiny text-muted">These changed in your settings since, so there is nothing here to undo.</p>}
      {status === "idle" && !allSaved && <p className="m-0 text-tiny text-muted">
        A dislike only means less of it in your plans — it never takes a food off the table.</p>}
      <div className="flex flex-wrap gap-2">{chips.map(({ p, label }) => {
        const isSaved = alreadySaved(p);
        const active = isSaved || (status === "idle" || status === "confirming" ? picked.has(p) : appliedSet.has(p));
        return status !== "idle" && !active ? null : <Button key={p} type="button" variant={active ? "primary" : "tertiary"}
          size="sm" aria-pressed={active} disabled={status !== "idle" || isSaved} onClick={() => toggle(p)}>
          {isSaved ? `${label} (saved)` : label}</Button>;
      })}</div>
      {message && <Notice tone={message.tone} title={message.title} onDismiss={() => setMessage(null)} />}
      {(status === "idle" || status === "confirming") && !allSaved && <div className="self-start">
        <Button variant="primary" size="sm" status={buttonStatus} confirmLabel="Added"
          disabled={!count({ dislikes: pickedOf("d"), cuisines: pickedOf("c") })}
          onClick={() => void onConfirm()}>Add to my taste preferences</Button></div>}
      {!noop && !changed && (status === "applied" || status === "undoing") && <div className="self-start">
        <Button variant="tertiary" size="sm" disabled={status === "undoing"} onClick={() => void onUndo()}>
          {status === "undoing" ? "Undoing…" : "Undo"}</Button></div>}
    </div>
  </section>;
}
