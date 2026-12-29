/** Zero-cost medical deflection before model or grounding work. */
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { needsDoctor } from "@/lib/coach/everyday-asks";
import { asksMedicineDose, asksMedicineEmergency, MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-questions";
import { asksForReminder, asksToChange } from "@/lib/coach/reminder-ask";
import { speaksOfReminders } from "@/lib/coach/reminder-change";
import { namesMedicine, remindsOfMedicine, risksMedicine } from "@/lib/coach/reminder-medicine";
import { saysWhen } from "@/lib/coach/reminder-time";
import { questionOnly } from "@/lib/coach/source";
import { byModel } from "@/lib/provenance";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { ModelState } from "@/lib/server/coach-turn/model-state";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import { asksAbout, KEPT, NO_TIME, NOT_SET } from "@/lib/server/coach-turn/reminder-gate";
import type { Started } from "@/lib/server/coach-turn/setup";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { remindersOn } from "@/lib/server/vapid";

const TO_THE_DOCTOR: TurnOutcome = { kind: "deflected", content: MEDICAL_DEFLECTION, toolCalls: [], body: {
  suggestions: [], actions: [], draft: null, deflected: true, toolsUsed: [],
  model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 },
} };
const TO_EMERGENCY: TurnOutcome = { ...TO_THE_DOCTOR, content: MEDICINE_EMERGENCY_REPLY };
/** Somebody already took too much. Read from their own words, and before anything else answers. */
export const emergency = ({ req: { text } }: Pick<OpenTurn, "req">): TurnOutcome | null => (asksMedicineEmergency(questionOnly(text)) ? TO_EMERGENCY : null);
export const deflect = (turn: Pick<OpenTurn, "req">): TurnOutcome | null =>
  emergency(turn) ?? (needsDoctor(turn.req.text) || asksMedicineDose(turn.req.text) ? TO_THE_DOCTOR : null);

/**
 * Who answers. An outcome: our fixed line, and no model runs. `lines`: "remind me to take my medication at 8", or "my medication at 8" after the
 * coach asked what the reminder is for. It asks nothing about the medicine, so the model may set it, and only lines of ours are shown.
 */
export async function whoAnswers(turn: OpenTurn, started: Started): Promise<TurnOutcome | "model" | "lines"> {
  const { question, req } = turn, rest = deflect(turn) ?? "model";
  if (rest === "model" && !namesMedicine(question)) return rest;
  const risks = risksMedicine(question);
  if (risks && speaksOfReminders(question)) return TO_THE_DOCTOR;
  if (!remindersOn() || question !== req.text) return rest;
  if (remindsOfMedicine(question)) return "lines";
  if (!risks && !remindsOfMedicine(question, true)) return rest;
  const history = await beforeDeadline(() => started.history, turn.replyDeadlineAt);
  if (history === LATE || !asksAbout(history.messages.findLast((m) => m.role === "assistant")?.content ?? null)) return rest;
  return risks ? TO_THE_DOCTOR : "lines";
}

/** The answer to such a request says when the reminder comes, that it is gone, or why nothing was done. It has no word, card or food of the model. */
export function medicineReply(question: string, state: ModelState): TurnOutcome {
  const actions = state.actions.filter((action) => action.kind === "set_reminder" || action.kind === "delete_reminder");
  const content = actions.length ? state.reminderSaid : state.reminderSaid ? NOT_SET
    : state.reminderRefused ?? (asksToChange(question) ? KEPT : asksForReminder(question) && !saysWhen(question) ? NO_TIME : null);
  if (!content) return TO_THE_DOCTOR;
  return { kind: "fast_path", content, messages: "full", provenance: byModel("coach"), telemetry: async () => undefined,
    toolCalls: { calls: [], actions, suggestions: [], composed: [] },
    body: { suggestions: [], actions, draft: null, composed: [], deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" }, timings: { model: state.modelMs, ground: state.groundMs } } };
}
