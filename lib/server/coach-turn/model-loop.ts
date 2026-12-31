/** Coach model loop with capacity/stall/key-failure fallback across same-key and cross-provider models. */
import { isCapacityFailure, worthAnotherModel } from "@/lib/ai/adapter";
import { geminiAttested, openRouterAttested } from "@/lib/ai/attestation";
import { coachOpenRouterFallbackModel, COACH_FALLBACK_MODEL_ID, COACH_MODEL_ID, GEMINI_COACH, isOpenRouterModelId } from "@/lib/ai/models";
import { openRouterConfigured } from "@/lib/ai/provider-env";
import { CallRefused, ProviderHttpError, SchemaRejection } from "@/lib/ai/call";
import { isCallerCancellation } from "@/lib/ai/failures";
import { mergeFoodEvidence } from "@/lib/coach/food-evidence";
import { ASSISTANT_NAME } from "@/lib/brand";
import { completedPlanReply } from "@/lib/coach/completed-plan";
import { completedIdeasReply } from "@/lib/coach/completed-ideas";
import { ABORT_CORRECTION, planTurn, TURN_LIMITS, TURN_STOP_REASONS, type TurnStep } from "@/lib/coach/turn";
import { turnStepOf } from "@/lib/coach/wire";
import { HttpError } from "@/lib/server/auth";
import { withWallClock } from "@/lib/server/coach-turn/deadline";
import { draftsHeldFor } from "@/lib/coach/draft-guard";
import { draftStream, type DraftStream } from "@/lib/server/coach-turn/draft";
import { settleFinalStep } from "@/lib/server/coach-turn/final-step";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { ModelEnv, ModelState } from "@/lib/server/coach-turn/model-state";
import { runToolBatch } from "@/lib/server/coach-turn/tool-batch";
import type { CoachModel, OpenTurn } from "@/lib/server/coach-turn/types";

const STALL_FALLBACK_MS = 5_000;
const OPENROUTER_KEY_OR_ROUTE = new Set([401, 402, 403, 404]);
const openRouterFallbackReady = () => openRouterConfigured() && openRouterAttested();
const nonRetryable = (e: unknown) =>
  isCallerCancellation(e) || e instanceof HttpError || e instanceof SchemaRejection || e instanceof CallRefused;
// Match only the provider stall timeout message so cancels never trigger a second model.
const stalledWithTime = (e: unknown, remainingMs: number, aborted: boolean) =>
  !aborted && remainingMs >= STALL_FALLBACK_MS && e instanceof Error && /did not answer within/i.test(e.message);
const openRouterKeyOrRouteFailure = (e: unknown, modelId: string) =>
  isOpenRouterModelId(modelId) && e instanceof ProviderHttpError && OPENROUTER_KEY_OR_ROUTE.has(e.status);

function fellBack(state: ModelState, to: string, started: number, reason: "capacity" | "failed" = "capacity"): void {
  state.fallbackReason = reason;
  console.warn("coach model fell back", { from: state.modelId, to, reason, after: `${Date.now() - started} ms` });
  state.modelId = to;
}

async function tryDifferentKeyFallback(
  openRouterPrimary: boolean, call: (modelId: string) => Promise<unknown>, state: ModelState, started: number, lastFailure: unknown,
): Promise<unknown> {
  const to = openRouterPrimary ? GEMINI_COACH : coachOpenRouterFallbackModel();
  if (openRouterPrimary ? !geminiAttested() : !openRouterFallbackReady()) throw lastFailure;
  fellBack(state, to, started);
  return call(to);
}

export async function runModelLoop(turn: OpenTurn, kit: TurnKit, env: ModelEnv, state: ModelState, model: CoachModel): Promise<void> {
  // A diet choice of the setup is no rule on the profile, so a preview could name a food that it leaves out.
  const sink = kit.dietFlags.length ? undefined : turn.deps.draft;
  const avoidFoods = sink && !draftsHeldFor(kit.profile)
    ? Promise.resolve().then(() => kit.replyPorts.hasAvoidFoods?.(turn.userId) ?? true) : undefined;
  const draft = draftStream(sink, kit.profile, () => mergeFoodEvidence(state.evidence, kit.foodEvidence), undefined, avoidFoods);
  try {
    for (let round = 0; round <= TURN_LIMITS.maxToolCalls; round += 1) {
      const output = await nextStep(turn, kit, state, model, draft);
      const step = planTurn({ toolCallsUsed: state.used, startedAt: kit.startedAt, now: turn.now(), limits: TURN_LIMITS }, output);
      state.step = step;
      if (output.kind === "abort" && step.kind === "abort" && step.reason === output.reason
        && !TURN_STOP_REASONS.has(output.reason) && !state.abortCorrectionRequested && round < TURN_LIMITS.maxToolCalls) {
        state.abortCorrectionRequested = true; state.transcript.push(ABORT_CORRECTION); continue;
      }
      if (step.kind === "final") { if (await settleFinalStep(turn, kit, env, state, step, round) === "retry") continue; break; }
      if (step.kind !== "tool" || await runToolBatch(turn, kit, env, state, step.calls) === "late") break;
      const completed = !turn.req.planSource && !turn.req.planSkipped?.length
        ? completedIdeasReply(turn.question, state.toolCalls, state.composed, state.blocks, state.suggestMessage)
          ?? completedPlanReply(turn.question, state.toolCalls, state.planReads, turn.clock.date) : null;
      if (completed) {
        const final: Extract<TurnStep, { kind: "final" }> = { kind: "final", text: completed };
        state.step = final;
        await settleFinalStep(turn, kit, env, state, final, round);
        break;
      }
    }
  } finally { draft.close(); }
}

async function nextStep(turn: OpenTurn, kit: TurnKit, state: ModelState, model: CoachModel, draft: DraftStream): Promise<TurnStep> {
  try {
    const started = Date.now(), remaining = () => kit.wallClockBudgetMs - (Date.now() - turn.realStartedAt);
    const stalled = (e: unknown) => stalledWithTime(e, remaining(), kit.turnAbort.signal.aborted);
    const call = (modelId: string, remainingMs = remaining()) => {
      if (remainingMs > 0) kit.turnAbort.signal.throwIfAborted();
      draft.reset();
      return withWallClock(() => model.step(modelId, state.transcript, remainingMs, draft.onText), remainingMs);
    };
    let generated: unknown;
    try { generated = await call(state.modelId); } catch (err) {
      const keyOrRoute = openRouterKeyOrRouteFailure(err, state.modelId);
      if (kit.turnAbort.signal.aborted || remaining() <= 0 || nonRetryable(err)
        || state.modelId !== COACH_MODEL_ID || !(keyOrRoute || isCapacityFailure(err) || stalled(err))) throw err;
      const openRouterPrimary = isOpenRouterModelId(state.modelId);
      const sameKey = openRouterPrimary ? coachOpenRouterFallbackModel() : COACH_FALLBACK_MODEL_ID;
      if (keyOrRoute) {
        if (!geminiAttested()) throw err;
        fellBack(state, GEMINI_COACH, started, "failed"); generated = await call(state.modelId);
      } else if (!openRouterPrimary && openRouterFallbackReady()) {
        try { generated = await tryDifferentKeyFallback(openRouterPrimary, call, state, started, err); } catch (crossErr) {
          const recoverableHttp = (crossErr instanceof ProviderHttpError && (crossErr.status === 400 || OPENROUTER_KEY_OR_ROUTE.has(crossErr.status)))
            || (crossErr instanceof Error && /\bopenrouter (?:400|401|402|403|404)\b/i.test(crossErr.message));
          if (kit.turnAbort.signal.aborted || remaining() <= 0 || nonRetryable(crossErr)
            || !(recoverableHttp || isCapacityFailure(crossErr) || stalled(crossErr))
            || sameKey === COACH_MODEL_ID || !(worthAnotherModel(err) || stalled(err))) throw crossErr;
          fellBack(state, sameKey, started); generated = await call(state.modelId);
        }
      } else if (sameKey !== state.modelId && (worthAnotherModel(err) || stalled(err))) {
        fellBack(state, sameKey, started);
        try { generated = await call(state.modelId); } catch (fbErr) {
          if (nonRetryable(fbErr) || !(isCapacityFailure(fbErr) || stalled(fbErr))) throw fbErr;
          generated = await tryDifferentKeyFallback(openRouterPrimary, call, state, started, fbErr);
        }
      } else generated = await tryDifferentKeyFallback(openRouterPrimary, call, state, started, err);
    }
    state.modelMs += Date.now() - started; draft.flush();
    return turnStepOf(generated, model.responseSchema);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("coach generation failed", { provider: isOpenRouterModelId(state.modelId) ? "openrouter" : "google",
      modelId: state.modelId, error: e instanceof Error ? { name: e.name, message: e.message.slice(0, 500) }
        : { name: "UnknownError", message: "non-Error rejection" } });
    throw new HttpError(503, "coach_unavailable", e instanceof Error && e.message.startsWith("circuit open")
      ? `${ASSISTANT_NAME} is having trouble reaching the model. Try again in a few minutes.`
      : `${ASSISTANT_NAME} is unavailable right now. Try again in a minute.`);
  }
}
