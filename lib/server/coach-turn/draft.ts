/** Throttled draft preview stream with whole-word emission and fail-closed Avoid-list gating. */
import { draftNamesBlocked, draftsHeldFor } from "@/lib/coach/draft-guard";
import { draftTextOf } from "@/lib/coach/draft-text";
import type { EvidenceByName } from "@/lib/coach/policy";
import { REPLY_MAX_CHARS, sanitiseReply } from "@/lib/coach/turn";
import type { ConstraintProfile } from "@/lib/policy/constraints";

export type DraftSink = (text: string) => void;
export const DRAFT_INTERVAL_MS = 80;
export type DraftStream = { onText: (raw: string) => void; reset: () => void; flush: () => void; close: () => void };
const SILENT: DraftStream = { onText: () => {}, reset: () => {}, flush: () => {}, close: () => {} };

/** A preview shows before the reply is checked, so text with no sentence end must not grow without limit. It ends on a
 *  whole word, or on a whole character where the text has no spaces. */
const previewOf = (reply: string): string =>
  reply.length <= REPLY_MAX_CHARS ? reply : reply.slice(0, REPLY_MAX_CHARS).replace(/\s+\S{0,60}$|[\uD800-\uDBFF]$/, "");

export function draftStream(
  sink: DraftSink | undefined, profile: ConstraintProfile, evidence: () => EvidenceByName,
  clock: { now: () => number; setTimer: (run: () => void, ms: number) => () => void } = {
    now: () => Date.now(), setTimer: (run, ms) => { const t = setTimeout(run, ms); return () => clearTimeout(t); },
  },
  avoidFoods?: Promise<boolean>,
): DraftStream {
  if (!sink || draftsHeldFor(profile)) { avoidFoods?.catch(() => {}); return SILENT; }
  let shown = "", pending: string | null = null, lastSent = -Infinity;
  let cancelTimer: (() => void) | null = null, held = false, closed = false, cleared = avoidFoods === undefined;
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
    if (!cleared) return;
    const wait = lastSent + DRAFT_INTERVAL_MS - clock.now();
    if (wait <= 0) { cancelTimer?.(); flush(); return; }
    cancelTimer ??= clock.setTimer(flush, wait);
  };
  const reset = () => { if (shown !== "" || pending !== null) offer(""); };
  avoidFoods?.then((has) => { if (closed) return; if (has) { hold(); return; } cleared = true; flush(); }, () => { if (!closed) hold(); });
  return {
    onText: (raw) => {
      if (raw === "") { reset(); return; }
      const written = draftTextOf(raw);
      if (written === null || closed || held) return;
      if (draftNamesBlocked(written, profile, evidence())) { hold(); return; }
      const whole = written.replace(/[\p{L}\p{N}'’]+$/u, "");
      const clean = whole.trim() === "" ? "" : previewOf(sanitiseReply(whole));
      if (clean !== (pending ?? shown)) offer(clean);
    },
    reset,
    flush: () => { if (cleared) { cancelTimer?.(); flush(); } },
    close: () => { closed = true; pending = null; cancelTimer?.(); cancelTimer = null; },
  };
}
