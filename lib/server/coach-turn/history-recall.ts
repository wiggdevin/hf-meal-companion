/** Owner-scoped saved-chat recall with optional cited synthesis when attested and supported. */
import { healthContextRefused } from "@/lib/ai/attestation";
import { COACH_MODEL_ID, isOpenRouterModelId } from "@/lib/ai/models";
import { isPastThreadQuestion } from "@/lib/coach/history-recall";
import { HttpError } from "@/lib/server/auth";
import { citedHistoryAnswer, recallSavedMessages } from "@/lib/server/coach-history-recall";
import { beforeDeadline, LATE, TIMEOUT_MESSAGE, unwrap } from "@/lib/server/coach-turn/deadline";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { Started } from "@/lib/server/coach-turn/setup";
import type { CoachModel, OpenTurn } from "@/lib/server/coach-turn/types";

export async function recallHistory(turn: OpenTurn, started: Started, model: CoachModel): Promise<TurnOutcome | null> {
  const { client, userId, req, replyDeadlineAt } = turn;
  const currentThreadRecall = !req.historySourceThreadId && req.threadId && !req.surface && isPastThreadQuestion(turn.question);
  if (!(req.historySourceThreadId || currentThreadRecall)) return null;
  const lookup = await beforeDeadline(() => recallSavedMessages(
    client, userId, (req.historySourceThreadId ?? req.threadId) as string, turn.question,
    { includeNeighbors: !!currentThreadRecall, requestZone: req.tz ?? null }), replyDeadlineAt);
  if (lookup === LATE) throw new HttpError(503, "timeout", TIMEOUT_MESSAGE);
  let content = lookup.answer, synthesisModel = "";
  if (lookup.sources.length) {
    try {
      const cap = Math.min(replyDeadlineAt - 3_000, Date.now() + 12_000);
      const profileRead = await beforeDeadline(() => started.profile, cap);
      if (profileRead !== LATE && !healthContextRefused(unwrap(profileRead).profile, COACH_MODEL_ID)) {
        const synthesis = await beforeDeadline(() => model.synthesizeHistory(lookup.sources), cap);
        const grounded = synthesis === LATE ? null : citedHistoryAnswer(synthesis, lookup.sources, lookup.matchTerms);
        if (grounded) { content = grounded; synthesisModel = COACH_MODEL_ID; }
      }
    } catch { /* Fall back to cited saved excerpts. */ }
  }
  return {
    kind: "history_recall", content, synthesisModel,
    toolCalls: { historySources: lookup.sources.map((s) => ({
      id: s.id, threadId: s.threadId, seq: s.seq, createdAt: s.createdAt, title: lookup.title, matchTerms: lookup.matchTerms })) },
    body: { suggestions: [], actions: [], draft: null, composed: [], deflected: false, toolsUsed: [],
      model: { provider: isOpenRouterModelId(synthesisModel) ? "openrouter" : "gemini", modelId: synthesisModel },
      timings: { model: 0, ground: 0 } },
  };
}
