/** The preview of a reply for an account with nothing to avoid: whole words as they come, throttled. `checked-draft.ts` has the other one. */
import { draftNamesBlocked } from "@/lib/coach/draft-guard";
import { draftOf } from "@/lib/coach/draft-text";
import type { EvidenceByName } from "@/lib/coach/policy";
import { REPLY_MAX_CHARS, sanitiseReply } from "@/lib/coach/turn";
import type { ConstraintProfile } from "@/lib/policy/constraints";

export type DraftSink = (text: string) => void;
export const DRAFT_INTERVAL_MS = 80;
export type DraftStream = { onText: (raw: string) => void; reset: () => void; flush: () => void; close: () => void };
export const SILENT: DraftStream = { onText: () => {}, reset: () => {}, flush: () => {}, close: () => {} };

/** Text with no sentence end must not grow without limit. It ends on a whole word, or on a whole character where the text has no spaces. */
const capped = (reply: string): string =>
  reply.length <= REPLY_MAX_CHARS ? reply : reply.slice(0, REPLY_MAX_CHARS).replace(/\s+\S{0,60}$|[\uD800-\uDBFF]$/, "");
/** What is written so far, as the finished reply would show it. */
export const previewOf = (written: string): string => written.trim() === "" ? "" : capped(sanitiseReply(written));

export function draftStream(
  sink: DraftSink, profile: ConstraintProfile, evidence: () => EvidenceByName,
  clock: { now: () => number; setTimer: (run: () => void, ms: number) => () => void } = {
    now: () => Date.now(), setTimer: (run, ms) => { const t = setTimeout(run, ms); return () => clearTimeout(t); },
  },
): DraftStream {
  let shown = "", pending: string | null = null, lastSent = -Infinity;
  let cancelTimer: (() => void) | null = null, held = false, closed = false;
  const send = (text: string) => {
    if (text === shown) return;
    shown = text; lastSent = clock.now();
    try { sink(text); } catch { /* closed stream */ }
  };
  const flush = () => {
    cancelTimer = null;
    if (pending === null || closed) return;
    const text = pending; pending = null; send(text);
  };
  const hold = () => { held = true; pending = null; cancelTimer?.(); cancelTimer = null; send(""); };
  const offer = (text: string) => {
    if (closed || held) return;
    pending = text;
    const wait = lastSent + DRAFT_INTERVAL_MS - clock.now();
    if (wait <= 0) { cancelTimer?.(); flush(); return; }
    cancelTimer ??= clock.setTimer(flush, wait);
  };
  const reset = () => { if (shown !== "" || pending !== null) offer(""); };
  return {
    onText: (raw) => {
      if (raw === "") { reset(); return; }
      const written = draftOf(raw)?.value;
      if (written === undefined || closed || held) return;
      if (draftNamesBlocked(written, profile, evidence())) { hold(); return; }
      const clean = previewOf(written.replace(/[\p{L}\p{N}'’]+$/u, ""));
      if (clean !== (pending ?? shown)) offer(clean);
    },
    reset,
    flush: () => { cancelTimer?.(); flush(); },
    close: () => { closed = true; pending = null; cancelTimer?.(); cancelTimer = null; },
  };
}
