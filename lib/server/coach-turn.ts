/** Coach turn orchestrator: flag -> emergency -> replay -> budget -> list of reminders, foods or rules -> deflection -> recall -> health gate -> fast path -> loop -> finish. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured } from "@/lib/ai/adapter";
import { coachTurnPayload } from "@/lib/ai/gemini-payloads";
import { COACH_MODEL_ID, isOpenRouterModelId } from "@/lib/ai/models";
import { generateOpenRouter } from "@/lib/ai/openrouter";
import { coachOpenRouterPayload } from "@/lib/ai/openrouter-payloads";
import { coachEnabled } from "@/lib/capabilities";
import { COACH_ATTEMPT_TIMEOUT_MS, COACH_TEMPERATURE, PER_CALL_TIMEOUT_MS, TURN_LIMITS, turnStepProviderSchema, turnStepWireSchemaFor } from "@/lib/coach/turn";
import type { CoachTurnRequest, CoachTurnResponse } from "@/lib/coach/types";
import { HttpError } from "@/lib/server/auth";
import { historySynthesisPrompt, historySynthesisSchema } from "@/lib/server/coach-history-recall";
import { runAttachment } from "@/lib/server/coach-turn/attachment";
import { emergency, medicineReply, whoAnswers } from "@/lib/server/coach-turn/deflect";
import { answerEmergency, emergencyClock } from "@/lib/server/coach-turn/emergency";
import { runFastPath } from "@/lib/server/coach-turn/fast-path";
import { finish } from "@/lib/server/coach-turn/finish";
import { readOutFoodLists } from "@/lib/server/coach-turn/food-list";
import { readOutFoodRules } from "@/lib/server/coach-turn/food-rules";
import { recallHistory } from "@/lib/server/coach-turn/history-recall";
import { readIntent } from "@/lib/server/coach-turn/intent";
import { armTurn } from "@/lib/server/coach-turn/kit";
import { prepareModelTurn } from "@/lib/server/coach-turn/model-context";
import { runModelLoop } from "@/lib/server/coach-turn/model-loop";
import { newModelState } from "@/lib/server/coach-turn/model-state";
import { listReminders } from "@/lib/server/coach-turn/reminder-list";
import { modelReply } from "@/lib/server/coach-turn/reply";
import { openTurn, passHealthGate, startTurn } from "@/lib/server/coach-turn/setup";
import type { CoachModel, StageDeps, Turn } from "@/lib/server/coach-turn/types";

export type TurnDeps = StageDeps & { generate?: typeof generateStructured; generateOpenRouter?: typeof generateOpenRouter };

/** Keeps `generate(` and `coachTurnPayload(` in this file for `lib/ai/call-registry.ts`. */
export function coachModel(turn: Pick<Turn, "userId" | "admin" | "question" | "today">, deps: TurnDeps = {}): CoachModel {
  const { userId, admin, question } = turn;
  const generate = deps.generate ?? generateStructured, generateOR = deps.generateOpenRouter ?? generateOpenRouter;
  const responseSchema = turnStepWireSchemaFor(turn.today);
  const shared = { userId, admin, attemptTimeoutMs: COACH_ATTEMPT_TIMEOUT_MS };
  return {
    responseSchema,
    synthesizeHistory: (sources) => {
      const prompt = historySynthesisPrompt(question, sources);
      const opts = { ...shared, schema: historySynthesisSchema, timeoutMs: 10_000, maxOutputTokens: 700, temperature: 0 };
      return isOpenRouterModelId(COACH_MODEL_ID)
        ? generateOR({ ...opts, modelId: COACH_MODEL_ID, payload: coachOpenRouterPayload(prompt) })
        : generate({ ...opts, route: { provider: "google", modelId: COACH_MODEL_ID }, payload: coachTurnPayload(prompt) });
    },
    step: (modelId, transcript, remainingMs, onText) => {
      const opts = { ...shared, schema: responseSchema, providerSchema: turnStepProviderSchema,
        timeoutMs: Math.max(1, Math.min(PER_CALL_TIMEOUT_MS, remainingMs)), temperature: COACH_TEMPERATURE,
        maxOutputTokens: TURN_LIMITS.maxOutputTokens, abandonOnCapacity: modelId === COACH_MODEL_ID, onText };
      return isOpenRouterModelId(modelId)
        ? generateOR({ ...opts, modelId, payload: coachOpenRouterPayload(transcript) })
        : generate({ ...opts, describeLimits: true, route: { provider: "google", modelId }, payload: coachTurnPayload(transcript) });
    },
  };
}

export async function runTurn(
  client: SupabaseClient, admin: SupabaseClient, userId: string, req: CoachTurnRequest, deps: TurnDeps = {},
): Promise<CoachTurnResponse> {
  if (!coachEnabled()) throw new HttpError(404, "not_found", "No such route.");
  const urgent = emergency({ req });
  if (urgent) return answerEmergency(startTurn(client, admin, userId, req, emergencyClock(deps)), urgent);
  const turn = startTurn(client, admin, userId, req, deps), model = coachModel(turn, deps);
  if (req.attachment) return runAttachment(turn, req.attachment);
  const opened = await openTurn(turn);
  if (opened.kind === "replay") return opened.response;
  const { turn: open, started } = opened;
  const listed = await listReminders(open) ?? await readOutFoodLists(open) ?? await readOutFoodRules(open); if (listed) return finish(open, listed);
  const answers = await whoAnswers(open, started), medicine = answers === "lines";
  if (typeof answers !== "string") return finish(open, answers);
  const recalled = medicine ? null : await recallHistory(open, started, model); if (recalled) return finish(open, recalled);
  const kit = armTurn(open, await passHealthGate(open, started)), intent = await readIntent(open, started);
  // A single-purpose fast path would discard other parts of a coordinated request.
  const withRoutine=!deps.connected && !!req.routineSharing && Object.values(req.routineSharing).some(Boolean);
  const fast = medicine || (withRoutine && !intent.localAvoid) ? { kind: "miss" as const, intentReason: intent.intentReason, preGroundMs: 0 } : await runFastPath(open, kit, intent);
  if (fast.kind !== "miss") return finish(open, fast);
  const { env, transcript } = await prepareModelTurn(open, kit, intent, fast.intentReason);
  const lists = env.context?.lists, state = newModelState(transcript, fast.preGroundMs, lists?.allAvoided ?? lists?.avoid ?? null);
  if (medicine) {
    // Nobody reads what the model writes about a medicine, so no preview of it goes out either.
    await runModelLoop({ ...open, deps: { ...open.deps, draft: undefined } }, kit, env, state, model);
    return finish(open, medicineReply(open.question, state));
  }
  await runModelLoop(open, kit, env, state, model);
  return finish(open, await modelReply(open, kit, env, state, intent));
}
