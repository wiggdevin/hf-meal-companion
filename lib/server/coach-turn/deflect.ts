/** Zero-cost medical deflection before model or grounding work. */
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

export function deflect(turn: OpenTurn): TurnOutcome | null {
  if (!classifyMedical(turn.req.text).deflect) return null;
  return { kind: "deflected", content: MEDICAL_DEFLECTION, toolCalls: [], body: {
    suggestions: [], actions: [], draft: null, deflected: true, toolsUsed: [],
    model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 },
  } };
}
