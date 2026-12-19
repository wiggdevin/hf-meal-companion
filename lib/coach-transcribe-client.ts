"use client";
/** Coach voice transcription fallback: sign, upload, and transcribe under one shared deadline. */
import { jsonInit } from "@/lib/client-http";
import { signAndUpload, UPLOAD_FAILED } from "@/lib/capture-client";
import { SLOW_COPY } from "@/lib/coach/dictation";
import { DEADLINES, isDeadline } from "@/lib/fetch-with-deadline";
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged } from "@/lib/device/account";
export const TRANSCRIBE_URL = "/api/coach/transcribe";
export { MAX_RECORDING_SECONDS as MAX_SECONDS, openMicRecorder } from "@/lib/capture-mic";
export const UPLOAD_FAILED_COPY = UPLOAD_FAILED;
export const TRANSCRIBE_FAILED_COPY = "Transcribing did not work. Type it, or try again.";
export type TranscribeOutcome = { ok: true; text: string; ms: number } | { ok: false; message: string };
export async function transcribeClip(
  clip: Blob, opts: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<TranscribeOutcome> {
  const giveUp = new AbortController();
  const outer = opts.signal;
  const onOuterAbort = () => giveUp.abort();
  if (outer?.aborted) giveUp.abort();
  else outer?.addEventListener("abort", onOuterAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<TranscribeOutcome>((resolve) => {
    timer = setTimeout(() => { giveUp.abort(); resolve({ ok: false, message: SLOW_COPY }); }, DEADLINES.transcribe);
  });
  try { return await Promise.race([uploadAndTranscribe(clip, opts, giveUp.signal), slow]); }
  finally { clearTimeout(timer); outer?.removeEventListener("abort", onOuterAbort); }
}
async function uploadAndTranscribe(
  clip: Blob, opts: { fetchImpl?: typeof fetch }, signal: AbortSignal,
): Promise<TranscribeOutcome> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const h = accountHandle();
  const uploaded = await signAndUpload("audio", clip, fetchFn, { signal, account: h });
  if (uploaded.kind === "failed") return { ok: false, message: uploaded.outcome.message };
  try {
    const res = await accountFetch(h, TRANSCRIBE_URL,
      jsonInit("POST", { path: uploaded.path }, { headers: { accept: "application/json" }, signal }),
      { budget: "transcribe", fetchImpl: fetchFn });
    if (!res.ok) return { ok: false, message: TRANSCRIBE_FAILED_COPY };
    const body = await accountJson<{ text?: unknown; ms?: unknown }>(h, res);
    if (typeof body.text !== "string") return { ok: false, message: TRANSCRIBE_FAILED_COPY };
    return { ok: true, text: body.text, ms: typeof body.ms === "number" ? body.ms : 0 };
  } catch (e) {
    rethrowAccountChanged(e);
    return { ok: false, message: isDeadline(e) ? SLOW_COPY : TRANSCRIBE_FAILED_COPY };
  }
}
