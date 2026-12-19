/** Streaming transport for `POST /api/coach`: relays draft previews, final turn, or deadline error. */
import { encodeStreamEvent, COACH_STREAM_TYPE, type CoachErrorBody, type CoachStreamEvent } from "@/lib/coach/stream-events";
import type { DraftSink } from "@/lib/server/coach-turn/draft";

export type StreamedTurn = {
  run: (draft: DraftSink) => Promise<unknown>;
  toError: (e: unknown) => Promise<{ status: number; body: CoachErrorBody }>;
  deadlineAt: number; timedOut: () => { status: number; body: CoachErrorBody };
};

export function streamTurn({ run, toError, deadlineAt, timedOut }: StreamedTurn): Response {
  const encoder = new TextEncoder();
  let finished = false, push: (event: CoachStreamEvent) => void = () => {}, end: () => void = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (event) => { if (!finished) try { controller.enqueue(encoder.encode(encodeStreamEvent(event))); } catch { finished = true; } };
      end = () => { if (!finished) { finished = true; try { controller.close(); } catch { /* already closed */ } } };
    },
    cancel() { finished = true; clearTimeout(timer); },
  });
  const last = (event: CoachStreamEvent) => { push(event); end(); };
  const timer = setTimeout(() => last({ t: "error", ...timedOut() }), Math.max(0, deadlineAt - Date.now()));
  void run((text) => push({ t: "draft", text })).then(
    (turn) => last({ t: "turn", body: turn }),
    async (e: unknown) => last({ t: "error", ...(await toError(e).catch(() => ({ status: 500, body: { error: "internal", message: "Something went wrong." } }))) }),
  ).finally(() => clearTimeout(timer));
  return new Response(body, {
    status: 200,
    headers: { "content-type": `${COACH_STREAM_TYPE}; charset=utf-8`, "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
