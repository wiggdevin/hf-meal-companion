/** Single exit for text coach turns: save rows, link `ai_calls`, start after-response sanity, build response. */
import { after } from "next/server";
import { AFTER_RESPONSE_BUDGET_MS } from "@/lib/coach/turn";
import { toMessageView } from "@/lib/coach/message-view";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { deterministicSanity } from "@/lib/log/sanity-deterministic";
import { attachDeterministicCoachSanity, hasCoachSanityTargets, startPersistedCoachSanity } from "@/lib/server/coach-sanity";
import { COACH_TURN_PURPOSES } from "@/lib/server/coach";
import { errMsg } from "@/lib/server/coach-helpers";
import { lastAiCallId, view, type MessageRow } from "@/lib/server/coach-threads";
import { AI_CALL_LOOKUP_GRACE_MS, beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { outcomeProvenance, stampProvenance, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

export async function finish(turn: OpenTurn, outcome: TurnOutcome): Promise<CoachTurnResponse> {
  const { client, admin, userId, req, deps, newId, save, threadId, seq, base, userRow } = turn;
  const provenance = outcomeProvenance(outcome);
  const linked = outcome.kind === "model" || (outcome.kind === "history_recall" && outcome.synthesisModel !== "");
  const aiCallId = !linked ? null : outcome.kind === "model"
    ? await beforeDeadline(() => lastAiCallId(admin, userId, COACH_TURN_PURPOSES), turn.replyDeadlineAt + AI_CALL_LOOKUP_GRACE_MS).then((id) => id === LATE ? null : id)
    : await lastAiCallId(admin, userId, COACH_TURN_PURPOSES);
  let assistantRow: MessageRow = {
    ...base, id: newId(), role: "assistant", content: outcome.content, seq: seq + 1,
    tool_calls: stampProvenance(outcome.toolCalls, provenance, outcome.body.rules),
    policy_checks: outcome.kind === "model" ? outcome.policyChecks : [], deflected: outcome.kind === "deflected",
    model_id: outcome.kind === "model" ? outcome.modelId : outcome.kind === "history_recall" ? outcome.synthesisModel || null : null,
    ai_call_id: aiCallId,
  };
  if (outcome.kind === "fast_path") await outcome.telemetry();
  const hasSanity = outcome.kind === "model" && hasCoachSanityTargets(assistantRow.tool_calls);
  if (hasSanity) assistantRow = { ...assistantRow, tool_calls: attachDeterministicCoachSanity(assistantRow.tool_calls, { deterministic: deterministicSanity }) };
  const [savedUser, savedAssistant] = await save(client, threadId, [userRow, assistantRow],
    // A refused medical question must not come back as the chat's name. The list shows the same words for a chat with no name.
    req.threadId === null ? outcome.kind === "deflected" ? "Untitled chat" : turn.question : null, undefined, outcome.kind === "model" ? outcome.memory : []);
  // With what became of each fact: the meal check below writes this column again.
  assistantRow = { ...assistantRow, seq: savedAssistant.seq, tool_calls: savedAssistant.tool_calls };
  let body = outcome.body;
  if (hasSanity) {
    const sanitySignal = AbortSignal.timeout(Math.max(1, AFTER_RESPONSE_BUDGET_MS - (Date.now() - turn.realStartedAt)));
    // Dynamic load is bounded by saveDeadlineAt so a slow import never turns a saved reply into a timeout.
    const sanityDeps = deps.sanity ? null : await beforeDeadline(() => import("@/lib/log/sanity")
      .then((m) => ({ check: m.checkSanity, schedule: (task: () => Promise<void>) => after(task) }))
      .catch((e: unknown) => { console.error("coach sanity import failed", { error: errMsg(e) }); return null; }),
      turn.saveDeadlineAt).then((loaded) => loaded === LATE ? null : loaded);
    const sanity = deps.sanity ? deps.sanity(admin, userId, assistantRow.id, assistantRow.tool_calls, sanitySignal)
      : sanityDeps ? startPersistedCoachSanity(admin, userId, assistantRow.id, assistantRow.tool_calls, sanitySignal, sanityDeps) : null;
    if (sanity) { body = { ...body, actions: sanity.actions }; void sanity.settled; }
  }
  const plain = outcome.kind === "deflected" || (outcome.kind === "fast_path" && outcome.messages === "plain");
  return { threadId, ...body, provenance, messages: [savedUser, assistantRow].map(plain ? view : toMessageView) };
}
