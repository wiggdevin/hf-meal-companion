/** Zero-cost medical deflection before model or grounding work. */
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { asksMedicineDose } from "@/lib/coach/medicine-questions";
import { isPlainReminder } from "@/lib/coach/reminder-ask";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { remindersOn } from "@/lib/server/vapid";

export function deflect(turn: OpenTurn): TurnOutcome | null {
  // "Remind me to take my medication at 8" asks nothing about it. The reminder says their own words and no advice.
  if (turn.question === turn.req.text && isPlainReminder(turn.question) && remindersOn()) return null;
  if (!classifyMedical(turn.req.text).deflect && !asksMedicineDose(turn.req.text)) return null;
  return { kind: "deflected", content: MEDICAL_DEFLECTION, toolCalls: [], body: {
    suggestions: [], actions: [], draft: null, deflected: true, toolsUsed: [],
    model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 },
  } };
}
