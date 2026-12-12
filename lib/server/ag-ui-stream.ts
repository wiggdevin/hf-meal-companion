import { AGUI_PROTOCOL_VERSION, encodeSseEvent, event, type AgUiEvent } from "@/lib/ag-ui/events";
import type { RunAgentInput } from "@/lib/ag-ui/input";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { CoachRateLimited } from "@/lib/server/coach";

type Options = Pick<RunAgentInput, "threadId" | "runId" | "parentRunId"> & {
  snapshot: unknown; signal: AbortSignal; deadlineAt: number;
  run: (signal: AbortSignal) => Promise<CoachTurnResponse>;
};

function emitReply(turn: CoachTurnResponse, send: (event: AgUiEvent) => void) {
  const reply = turn.messages.findLast(m => m.role === "assistant");
  if (!reply) throw new Error("Missing coach reply");
  const messageId = reply.id;
  const cards = [
    ...(reply.blocks ?? []), ...(turn.composed ?? reply.composed ?? []),
    ...(turn.suggestions ?? []), ...(turn.actions ?? reply.actions ?? []),
    ...(turn.draft ? [turn.draft] : []), ...(reply.tasteChips ? [reply.tasteChips] : []),
  ];
  if (cards.length) send(event("ACTIVITY_SNAPSHOT", {
    messageId: `${messageId}:cards`, activityType: "COACH_CARDS", content: { cards }, replace: true,
  }));
  send(event("TEXT_MESSAGE_START", { messageId, role: "assistant" }));
  if (reply.content) send(event("TEXT_MESSAGE_CONTENT", { messageId, delta: reply.content }));
  send(event("TEXT_MESSAGE_END", { messageId }));
}

export function streamAgent({ threadId, runId, parentRunId, snapshot, signal, deadlineAt, run }: Options) {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let stop: (cancelled?: boolean) => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (e: AgUiEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(encodeSseEvent(e)));
        } catch {
          stop(true);
        }
      };
      const disconnect = () => stop();
      stop = (cancelled = false) => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", disconnect);
        abort.abort();
        if (!cancelled) {
          try {
            controller.close();
          } catch {
            /* Stream already closed or errored during a concurrent disconnect/timeout race. */
          }
        }
      };
      const timer = setTimeout(() => {
        send(event("RUN_ERROR", { code: "timeout", message: "The coach timed out." }));
        stop();
      }, Math.max(0, deadlineAt - Date.now()));
      if (signal.aborted) return stop();
      signal.addEventListener("abort", disconnect, { once: true });
      const ids = { threadId, runId };
      const step = { stepName: "coach_turn" };
      send(event("RUN_STARTED", { ...ids, parentRunId: parentRunId ?? undefined,
        protocolVersion: AGUI_PROTOCOL_VERSION }));
      send(event("STATE_SNAPSHOT", { snapshot }));
      send(event("STEP_STARTED", step));
      // Do not return this promise from start. The reader must be able to cancel a pending turn.
      void (async () => {
        try {
          const turn = await run(abort.signal);
          if (closed) return;
          emitReply(turn, send);
          send(event("STEP_FINISHED", step));
          send(event("RUN_FINISHED", ids));
        } catch (error) {
          const limited = error instanceof CoachRateLimited;
          send(event("RUN_ERROR", limited
            ? { code: error.code, message: error.message }
            : { code: "coach_unavailable", message: "The coach could not finish this turn." }));
        } finally { stop(); }
      })();
    },
    cancel() { stop(true); },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no",
  } });
}
