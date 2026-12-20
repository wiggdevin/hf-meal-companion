"use client";
import { useEffect, useRef, useState } from "react";
import { Pill } from "@/components/Sheet";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import DietaryTextHint from "@/components/ui/DietaryTextHint";
import Thinking from "@/components/ui/Thinking";
import { CUISINE_LABELS, CUISINES, type CuisineKey } from "@/lib/profile/cuisines";
import { requestTasteChips } from "@/lib/profile/prefs-client";
import { readTasteChipsEnabled, type TasteChipsAvailability } from "@/lib/profile/taste-enabled-client";
import { confirmTasteChips, newTasteActionId, undoTasteChips } from "@/lib/profile/taste-confirm-client";
import { TASTE_CONFIRM_ERRORS, type TasteConfirmSource, type TasteKeys } from "@/lib/profile/taste-confirm";
import { SENSORY_TAG_TEXT, type TasteSuggestion } from "@/lib/profile/taste-chips";
import type { TasteDislike } from "@/lib/profile/taste";

export const TASTE_PICK_MAX = 3;
type Picked = { kind: "dislike"; key: TasteDislike; label: string } | { kind: "cuisine"; key: CuisineKey; label: string };
type Outcome<T = unknown> = { ok: true; result: T } | { ok: false; reason: string; message?: string; code?: string };
const pickedId = (p: Picked) => `${p.kind}:${p.key}`;
const keysToIds = (k: TasteKeys) => [...k.dislikes.map((x) => `dislike:${x}`), ...k.cuisines.map((x) => `cuisine:${x}`)];
const PRESET_DISLIKES: readonly TasteDislike[] = ["t:spicy_hot", "t:bitter", "t:sour", "t:strong_fish", "t:slimy", "t:gamey"];
const PRESET_CUISINES: readonly CuisineKey[] = CUISINES.slice(0, 6);

export function tasteDislikeLabel(key: TasteDislike): string {
  if (!key.startsWith("t:")) return key.slice(2);
  const tag = key.slice(2) as keyof typeof SENSORY_TAG_TEXT;
  return SENSORY_TAG_TEXT[tag]?.label ?? tag;
}
export function tasteWriteFailure(error: unknown): string {
  const o = error as Outcome | null | undefined;
  if (o?.ok === false) {
    if (o.reason === "offline") return "This waits for a connection.";
    if (o.reason === "retry") return o.message || "No connection. Try again.";
    if (o.reason === "refused") return o.message || "That did not save. Try again.";
  }
  return "That did not save. Try again.";
}
export function unwrapTasteOutcome<T>(promise: Promise<Outcome<T>>): Promise<T> {
  const sent = promise.then((o) => { if (o.ok) return o.result; throw o; });
  sent.catch(() => {});
  return sent;
}

export default function TasteChipsField({ source, heading, availability, onDisabled }: {
  source: TasteConfirmSource; heading?: string; availability?: TasteChipsAvailability; onDisabled?: () => void;
}) {
  const [selfProbed, setSelfProbed] = useState(false), [forcedOff, setForcedOff] = useState(false);
  const [text, setText] = useState(""), [checking, setChecking] = useState(false), [failed, setFailed] = useState(false);
  const [suggestion, setSuggestion] = useState<TasteSuggestion | null>(null);
  const [picked, setPicked] = useState<Picked[]>([]), [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const pendingActionId = useRef<string | null>(null), seq = useRef(0), feedback = useActionFeedback();
  const enabled = !forcedOff && (availability !== undefined ? availability === "enabled" : selfProbed);

  useEffect(() => {
    if (availability !== undefined) return;
    let live = true;
    void readTasteChipsEnabled().then((r) => { if (live && r === "enabled") setSelfProbed(true); }, () => {});
    return () => { live = false; };
  }, [availability]);

  async function check(value: string) {
    const mine = ++seq.current; setChecking(true);
    const ans = await requestTasteChips(value).catch(() => ({ ok: false, reason: "failed" }) as const);
    if (mine !== seq.current) return;
    setChecking(false);
    if (!ans.ok) {
      if (ans.reason === "disabled") { setForcedOff(true); onDisabled?.(); return; }
      setSuggestion(null); setFailed(true); return;
    }
    setFailed(false); setSuggestion(ans.suggestion); setPicked([]); pendingActionId.current = null;
  }
  const onBlur = () => {
    const v = text.trim();
    if (!v) { seq.current += 1; setChecking(false); setSuggestion(null); setFailed(false); return; }
    void check(v);
  };
  const toggle = (opt: Picked) => {
    if (feedback.phase === "pending") return;
    pendingActionId.current = null;
    setPicked((prev) => {
      const id = pickedId(opt);
      if (prev.some((p) => pickedId(p) === id)) return prev.filter((p) => pickedId(p) !== id);
      return prev.length >= TASTE_PICK_MAX ? prev : [...prev, opt];
    });
  };
  const undo = (actionId: string, ids: string[]) => {
    const sent = unwrapTasteOutcome(undoTasteChips(actionId));
    void feedback.run(() => sent, { kind: "commit", confirm: "notice", successMessage: "Removed.", failureMessage: tasteWriteFailure })
      .then((r) => { if (r.ok) setConfirmed((prev) => { const n = new Set(prev); ids.forEach((id) => n.delete(id)); return n; }); });
  };
  const confirm = () => {
    if (!picked.length) return;
    const actionId = pendingActionId.current ?? newTasteActionId();
    pendingActionId.current = actionId;
    const ids = picked.map(pickedId);
    const sent = unwrapTasteOutcome(confirmTasteChips({
      actionId, source,
      dislikes: picked.filter((p): p is Extract<Picked, { kind: "dislike" }> => p.kind === "dislike").map((p) => p.key),
      cuisines: picked.filter((p): p is Extract<Picked, { kind: "cuisine" }> => p.kind === "cuisine").map((p) => p.key),
    }));
    void feedback.run(() => sent, { kind: "commit", failureMessage: tasteWriteFailure }).then((r) => {
      if (!r.ok) {
        const o = r.error as Outcome | null | undefined;
        if (o?.ok === false && o.reason === "refused" && o.code === TASTE_CONFIRM_ERRORS.settingsNotSynced) {
          feedback.notify({ tone: "error", message: tasteWriteFailure(o), action: { label: "Try again", action: confirm } });
        }
        return;
      }
      pendingActionId.current = null;
      const addedIds = keysToIds(r.value.added);
      setConfirmed((prev) => new Set([...prev, ...addedIds, ...keysToIds(r.value.present)]));
      setPicked((prev) => prev.filter((p) => !ids.includes(pickedId(p))));
      const capped = r.value.capped.dislikes.length + r.value.capped.cuisines.length;
      const message = capped > 0 ? `Saved. ${capped} ${capped === 1 ? "wasn't" : "weren't"} added — the limit is reached.`
        : addedIds.length > 0 ? "Saved." : "Already set.";
      feedback.notify({ tone: "success", message, action: addedIds.length > 0 ? { label: "Undo", action: () => undo(actionId, addedIds) } : undefined });
    });
  };

  if (!enabled) return null;
  const presets = suggestion?.route === "send" && !suggestion.jev;
  const options: Picked[] = suggestion?.route !== "send" ? [] : presets
    ? [...PRESET_DISLIKES.map((key): Picked => ({ kind: "dislike", key, label: tasteDislikeLabel(key) })),
      ...PRESET_CUISINES.map((key): Picked => ({ kind: "cuisine", key, label: CUISINE_LABELS[key] }))]
    : [...suggestion.dislikes.map((c): Picked => ({ kind: "dislike", key: c.key, label: c.label })),
      ...suggestion.cuisines.map((c): Picked => ({ kind: "cuisine", key: c.key, label: CUISINE_LABELS[c.key] }))];
  const field = <div className="flex flex-col gap-3">
    <label className="flex flex-col gap-2">
      <span className="text-caption font-medium text-charcoal">A taste, in your own words</span>
      <input value={text} onChange={(e) => setText(e.target.value)} onBlur={onBlur} enterKeyHint="done"
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
        placeholder="e.g. I can&rsquo;t stand cilantro, or I grew up on Tex-Mex"
        className="well px-3 py-3 outline-none min-h-11 text-caption font-normal text-charcoal" />
    </label>
    {checking && <Thinking label="Reading what you wrote…" size="compact" />}
    {!checking && failed && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="m-0 text-tiny font-light text-muted" role="status">No suggestions right now.</p>
      <Button variant="tertiary" size="sm" onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (text.trim()) void check(text.trim()); }}>Try again</Button>
    </div>}
    {!checking && suggestion?.route === "local" && <DietaryTextHint offer={suggestion.offer} />}
    {!checking && suggestion?.route === "send" && <>
      {!options.length ? <p className="m-0 text-tiny font-light text-muted">Nothing to suggest from that yet.</p>
        : <div className="flex flex-col gap-2">
          {presets && <p className="m-0 text-tiny font-light text-muted">
            We couldn&rsquo;t read suggestions from that just now — pick any that fit instead:</p>}
          <div role="group" aria-label={presets ? "Taste chips to pick from" : "Suggested taste chips"} className="flex flex-wrap gap-2">
            {options.map((opt) => {
              const id = pickedId(opt), isConfirmed = confirmed.has(id);
              const isPicked = isConfirmed || picked.some((p) => pickedId(p) === id);
              return <Pill key={id} active={isPicked} disabled={isConfirmed || (!isPicked && picked.length >= TASTE_PICK_MAX) || feedback.phase === "pending"}
                onClick={() => toggle(opt)}>{opt.label}</Pill>;
            })}
          </div>
          <p className="m-0 text-tiny font-light text-muted">A dislike only lowers how often a food comes up — it never rules a food out.</p>
        </div>}
      <div className="flex items-center gap-3">
        <Button variant="primary" size="sm" {...feedback.controlProps}
          disabled={feedback.controlProps.disabled || !picked.length} confirmLabel="Saved" onClick={confirm}>Confirm</Button>
        <span className="text-tiny font-light text-muted" aria-live="polite">{picked.length} of {TASTE_PICK_MAX} picked</span>
      </div>
    </>}
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </div>;
  return heading ? <div className="border-t border-hairline pt-4">
    <p className="m-0 mb-2 text-caption font-normal text-charcoal">{heading}</p>{field}</div> : field;
}
