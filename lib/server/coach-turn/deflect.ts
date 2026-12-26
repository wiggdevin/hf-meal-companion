/** Zero-cost medical deflection before model or grounding work. */
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { asksMedicineDose } from "@/lib/coach/medicine-questions";
import { asksToChange } from "@/lib/coach/reminder-ask";
import { remindsOfMedicine } from "@/lib/coach/reminder-medicine";
import { byModel } from "@/lib/provenance";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { ModelState } from "@/lib/server/coach-turn/model-state";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import { asksAbout, KEPT, NOT_SET } from "@/lib/server/coach-turn/reminder-gate";
import type { Started } from "@/lib/server/coach-turn/setup";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { remindersOn } from "@/lib/server/vapid";

export function deflect(turn: OpenTurn): TurnOutcome | null {
  if (!classifyMedical(turn.req.text).deflect && !asksMedicineDose(turn.req.text)) return null;
  return { kind: "deflected", content: MEDICAL_DEFLECTION, toolCalls: [], body: {
    suggestions: [], actions: [], draft: null, deflected: true, toolsUsed: [],
    model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 },
  } };
}

/** "Remind me to take my medication at 8", or "my medication at 8" after the coach asked what the reminder is for. It asks nothing about the medicine. */
export async function onlyRemindsOfMedicine(turn: OpenTurn, started: Started): Promise<boolean> {
  if (!remindersOn() || turn.question !== turn.req.text) return false;
  if (remindsOfMedicine(turn.question)) return true;
  if (!remindsOfMedicine(turn.question, true)) return false;
  const history = await beforeDeadline(() => started.history, turn.replyDeadlineAt);
  return history !== LATE && asksAbout(history.messages.findLast((m) => m.role === "assistant")?.content ?? null);
}

/** The answer to such a request says when the reminder comes, that it is gone, or why nothing was done. It has no word, card or food of the model. */
export function medicineReply(question: string, state: ModelState, deflected: TurnOutcome): TurnOutcome {
  const actions = state.actions.filter((action) => action.kind === "set_reminder" || action.kind === "delete_reminder");
  const content = actions.length ? state.reminderSaid : state.reminderSaid ? NOT_SET : state.reminderRefused ?? (asksToChange(question) ? KEPT : null);
  if (!content) return deflected;
  return { kind: "fast_path", content, messages: "full", provenance: byModel("coach"), telemetry: async () => undefined,
    toolCalls: { calls: [], actions, suggestions: [], composed: [] },
    body: { suggestions: [], actions, draft: null, composed: [], deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" }, timings: { model: state.modelMs, ground: state.groundMs } } };
}
