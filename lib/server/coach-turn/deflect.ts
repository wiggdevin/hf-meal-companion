/** Zero-cost medical deflection before model or grounding work. */
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { needsDoctor } from "@/lib/coach/everyday-asks";
import { asksMedicineDose } from "@/lib/coach/medicine-questions";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

export function deflect(turn: OpenTurn): TurnOutcome | null {
  if (!needsDoctor(turn.req.text) && !asksMedicineDose(turn.req.text)) return null;
  return { kind: "deflected", content: MEDICAL_DEFLECTION, toolCalls: [], body: {
    suggestions: [], actions: [], draft: null, deflected: true, toolsUsed: [],
    model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 },
  } };
}
