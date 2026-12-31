/** Jev intent pre-pass alongside thread history read, plus after-response intent telemetry. */
import { classifyIntent, intentFallbackReason, type IntentFallbackReason, type IntentResult } from "@/lib/coach/intent";
import { asksForReminder, asksToChange } from "@/lib/coach/reminder-ask";
import { errMsg } from "@/lib/server/coach-helpers";
import { intentEvent, recordCoachIntentEvent } from "@/lib/server/coach-intent-telemetry";
import { afterResponse, beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { Started, ThreadHistory } from "@/lib/server/coach-turn/setup";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { remindersOn } from "@/lib/server/vapid";
import { localAvoidCommand } from "@/lib/profile/local-avoid-command";
import { leavesOut } from "@/lib/server/coach-turn/leaves-out";

export function foodMentions(message: string): string[] | undefined {
  const patterns = [
    /\b(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+|the\s+)?(?:eats|avoid)(?:\s+list)?\b/gi,
    /\b(?:remove|take)\s+(.+?)\s+(?:from|off)\s+(?:my\s+|the\s+)?(?:eats|avoid)(?:\s+list)?\b/gi,
  ];
  const found = patterns.flatMap((p) => Array.from(message.matchAll(p), (m) => ({ at: m.index, name: m[1].replace(/\s+back$/i, "").trim() })))
    .filter((m) => m.name.length > 0).sort((a, b) => a.at - b.at);
  return found.length ? found.map((m) => m.name) : undefined;
}

export type IntentRead = Awaited<ReturnType<typeof readIntent>>;

export async function readIntent(turn: OpenTurn, started: Started) {
  const { admin, userId, req, question, deps, clock, replyDeadlineAt } = turn;
  const intentStarted = Date.now(), leftOut = leavesOut(question).length > 0, localAvoidCandidate = leftOut ? null : localAvoidCommand(question), mentionedFoods = foodMentions(question);
  const structuredPlan = req.planningSlot && req.surface === "plan" ? { kind: "meal" as const, count: 3, fitRemaining: true, slot: req.planningSlot } : null;
  const [historyRead, classifiedRead] = await Promise.all([
    beforeDeadline(() => started.history, replyDeadlineAt),
    structuredPlan || localAvoidCandidate ? Promise.resolve(null)
      : beforeDeadline(() => (deps.classifyIntent ?? classifyIntent)(question, {
        now: clock.now, userId, ...(mentionedFoods ? { foodsMentioned: mentionedFoods } : {}) }).catch(() => null), replyDeadlineAt),
  ]);
  const history = historyRead === LATE ? { summary: null, messages: [] as ThreadHistory["messages"], pendingDraft: null } : historyRead;
  const said = history.messages.findLast((m) => m.role === "assistant"), clarifying = !!said?.asked || /\?\s*$/.test(said?.content ?? "");
  const localAvoid = !clarifying && historyRead !== LATE ? localAvoidCandidate : null;
  const intentResult = classifiedRead === LATE ? null : classifiedRead, intentMs = Date.now() - intentStarted;
  let telemetryWritten = false;
  const recordIntent = async (fastPathTaken: boolean, reason: IntentFallbackReason) => afterResponse(async () => {
    if (telemetryWritten) return;
    telemetryWritten = true;
    // Map `show_chart` to `question` for the deployed telemetry table constraint.
    const telemetryIntent = intentResult?.intent === "show_chart" ? { ...intentResult, intent: "question" as const } as IntentResult : intentResult;
    const payload = localAvoid ? { intent: "add_to_avoid" as const, winningConfidence: null, minArgumentConfidence: null, fastPathTaken, fallbackReason: reason, latencyMs: 0 }
      : structuredPlan ? { intent: "suggest_options" as const, winningConfidence: null, minArgumentConfidence: null, fastPathTaken, fallbackReason: reason, latencyMs: 0 }
      : intentEvent(telemetryIntent, fastPathTaken, reason, intentMs);
    await recordCoachIntentEvent(admin, userId, payload).catch((e: unknown) => console.error("coach intent telemetry failed", { error: errMsg(e) }));
  });
  let intentReason: IntentFallbackReason = structuredPlan ? "none" : intentResult === null ? "jev_down" : intentFallbackReason(intentResult, question);
  // Only the model reads what a question is about, and only it sets or changes a reminder ("remind me to log my lunch at 1"), so the fast path does not answer these.
  if (intentReason === "none" && !structuredPlan && (question !== req.text || (remindersOn() && (asksForReminder(question) || asksToChange(question))))) intentReason = "clarifying";
  // "I don't eat pork" gets a card for the food rules, and that comes with the reply of the model.
  if (intentReason === "none" && !structuredPlan && leftOut) intentReason = "clarifying";
  if (!structuredPlan && clarifying && (localAvoidCandidate || intentReason === "none")) intentReason = "clarifying";
  return { history, intentResult, intentMs, structuredPlan, intentReason, recordIntent, ...(localAvoid ? { localAvoid } : {}) };
}
