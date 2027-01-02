/** Jev / Plan-sheet fast path: answers eligible chart, suggestion, or single-action turns without Gemini. */
import { coordinateRoutine, reviewRoutinePlan } from "./routine-actions";
import { asksToSwap } from "@/lib/coach/quick-swap";
import { actionsInScope } from "@/lib/coach/scope";
import { groundActions, type CoachAction } from "@/lib/coach/actions";
import { hydrateRecipeResults, runDirectBlockTool } from "@/lib/coach/blocks";
import { bodyByWeek, bodyChartReply, isBodyChart } from "@/lib/coach/blocks/hydrate-body-chart";
import { trendByWeek } from "@/lib/coach/blocks/hydrate-chart";
import { hydrateFoodIdeas } from "@/lib/coach/blocks/hydrate-food-ideas";
import type { ComposedMeal } from "@/lib/coach/compose";
import { validateToolCall } from "@/lib/coach/dispatch";
import type { RecipeSuggestionResult } from "@/lib/coach/executors";
import { isFastPathEligible, type ClassifiedIntentResult, type Intent, type IntentFallbackReason } from "@/lib/coach/intent";
import type { SuggestionResult } from "@/lib/coach/suggest";
import { SUGGEST_RETRY_MESSAGE } from "@/lib/coach/suggest-messages";
import type { UiBlock } from "@/lib/coach/ui-blocks";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { HttpError } from "@/lib/server/auth";
import { buildCoachContext } from "@/lib/server/coach-context";
import { logErr } from "@/lib/server/coach-helpers";
import { applyGroundedActionPolicies } from "@/lib/server/coach-role-advice";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { waitingText } from "@/lib/coach/actions/confirm";
import { fastPathAction, fastPathReply, fastSuggestionReply } from "@/lib/server/coach-turn/fast-path-copy";
import type { IntentRead } from "@/lib/server/coach-turn/intent";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import { validatedBlocks, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { judgeUnderRules } from "@/lib/server/rules-stamp";
import { BY_APP, byJev, type Provenance } from "@/lib/provenance";

const JEV_INTENT: Provenance = byJev("coach-intent");
export type FastPathMiss = { kind: "miss"; intentReason: IntentFallbackReason; preGroundMs: number };
type SuggestionArgs = NonNullable<IntentRead["structuredPlan"]> | ClassifiedIntentResult<"suggest_options">["args"];

async function inTime<T>(turn: OpenTurn, kit: TurnKit, start: () => Promise<T>): Promise<T> {
  const result = await beforeDeadline(start, turn.replyDeadlineAt);
  if (result !== LATE) return result;
  kit.turnAbort.abort();
  throw new Error("the fast path ran out of time");
}

function fastOutcome(o: {
  content: string; messages: "plain" | "full"; provenance: Provenance; intent: ClassifiedIntentResult["intent"];
  intentMs: number; groundMs: number; calls: unknown[]; toolsUsed: string[]; ok: boolean; reason: IntentFallbackReason;
  recordIntent: IntentRead["recordIntent"]; actions?: CoachAction[]; composed?: ComposedMeal[]; blocks?: UiBlock[];
  fastPath?: true; bodyIntent?: Intent | undefined; rules?: RulesStamp | null;
}): TurnOutcome {
  const actions = o.actions ?? [], composed = o.composed ?? [], fastFlag = o.fastPath ? { fastPath: true as const } : {};
  const bodyIntent = "bodyIntent" in o ? o.bodyIntent : o.intent === "show_chart" ? undefined : o.intent;
  return {
    kind: "fast_path", content: o.content, messages: o.messages, provenance: o.provenance,
    toolCalls: { calls: o.calls, actions, suggestions: [], composed, ...(o.blocks ? { blocks: o.blocks } : {}), ...fastFlag, intent: o.intent },
    telemetry: () => o.recordIntent(o.ok, o.reason),
    body: {
      suggestions: [], actions, draft: null, composed, ...fastFlag,
      ...(bodyIntent ? { intent: bodyIntent } : {}), ...(o.rules === undefined ? {} : { rules: o.rules }),
      deflected: false, toolsUsed: o.toolsUsed, model: { provider: "gemini", modelId: "" },
      timings: { intent: o.intentMs, model: 0, ground: o.groundMs },
    },
  };
}

export async function runFastPath(turn: OpenTurn, kit: TurnKit, intent: IntentRead): Promise<TurnOutcome | FastPathMiss> {
  const { client, admin, userId, req, question, newId, today } = turn;
  const { intentResult, intentMs, structuredPlan, recordIntent, localAvoid } = intent;
  let { intentReason } = intent, preGroundMs = 0;

  // Plan-sheet photos/links (`planSource`) and refills (`planSkipped`) require the model turn.
  if (!req.planSource && !req.planSkipped?.length
    && (localAvoid || structuredPlan || (intentResult && intentReason === "none" && isFastPathEligible(intentResult, question)))) {
    if (intentResult?.intent === "show_chart" && intentResult.args.chart) return chartFastPath(turn, kit, intent, intentResult);
    const mixed = /\b(?:log|logged|ate|eaten|had|track)\b/i.test(question) && /\b(?:find|search|show|suggest|ideas?|recommend|look for)\b/i.test(question);
    const suggestionArgs = mixed || (!req.surface && asksToSwap(question)) ? null : structuredPlan ?? (intentResult?.intent === "suggest_options" ? intentResult.args : null);
    if (suggestionArgs) {
      const validated = validateToolCall("suggest_options", {
        kind: suggestionArgs.kind, count: suggestionArgs.count ?? 3, fitRemaining: suggestionArgs.fitRemaining,
        ...(suggestionArgs.slot ? { slot: suggestionArgs.slot } : {}), ...(suggestionArgs.kind === "recipe" ? { wish: question.slice(0, 200) } : {}),
      });
      if (validated.ok) return suggestionFastPath(turn, kit, intent, suggestionArgs, validated.args);
      intentReason = "grounding";
    }
    const candidate = req.surface === "recipes" ? null : localAvoid
      ? { kind: "add_to_avoid" as const, name: localAvoid } : intentResult ? fastPathAction(intentResult, today, kit.blocks.today, question) : null;
    const scoped = candidate && actionsInScope([candidate], req.scope).length === 1 ? candidate : null;
    const fastNotices: string[] = [];
    const coordinated = scoped ? coordinateRoutine([scoped], question, fastNotices) : [];
    const input = coordinated.length === 1 && !fastNotices.length ? coordinated[0] : null;
    if (input && (intentResult || localAvoid)) {
      const actionIntent = localAvoid ? "add_to_avoid" : intentResult!.intent, started = Date.now();
      try {
        const policy = await inTime(turn, kit, async () => {
          const grounded = await groundActions(userId, [input], kit.profile, {
            searchFoods: kit.turnPorts.searchFoods, newActionId: newId,
            sameNameRefIds: async (uid, name) => (await import("@/lib/server/catalog-names")).sameNameRefIds(client, admin, uid, name),
          });
          return grounded.actions.length === 1 && !grounded.clarifications.length
            ? applyGroundedActionPolicies(admin, userId, grounded.actions, kit.profile) : null;
        });
        preGroundMs = Date.now() - started;
        if (policy?.actions.length === 1 && !policy.recipeRefusals.length) {
          const actions = reviewRoutinePlan(policy.actions, req.routineSharing);
          const words = actions[0].reviewWithRoutine ? "Review the proposed change." : fastPathReply(actions[0], kit.blocks.today);
          return fastOutcome({
            content: waitingText([words, ...policy.logNotices].join(" "), actions), messages: "plain",
            provenance: localAvoid ? BY_APP : JEV_INTENT, intent: actionIntent,
            bodyIntent: actionIntent === "show_chart" ? undefined : actionIntent,
            intentMs, groundMs: preGroundMs, calls: [], toolsUsed: [], actions, fastPath: true, ok: true, reason: "none", recordIntent,
          });
        }
      } catch (error) { preGroundMs = Date.now() - started; logErr("coach action fast-path grounding failed", error); }
      intentReason = "grounding";
    }
  }
  return { kind: "miss", intentReason, preGroundMs };
}

async function chartFastPath(turn: OpenTurn, kit: TurnKit, intent: IntentRead, intentResult: ClassifiedIntentResult<"show_chart">): Promise<TurnOutcome> {
  const { client, admin, userId, deps, newId, clock, today } = turn, started = Date.now();
  let block: UiBlock | null = null, content = "I could not load that chart right now. Try again in a minute.", ok = false;
  try {
    const chart = intentResult.args;
    const hydrated = await inTime(turn, kit, async () => {
      const context = chart.chart === "macros_today"
        ? await buildCoachContext(admin, client, userId, clock, { intent: "question", message: turn.question }) : null;
      return runDirectBlockTool("show_chart", chart, { admin, userId, date: today, tz: clock.tz, context, profile: kit.profile, newId, ...kit.blocks, ...deps.blocks });
    });
    block = hydrated.block; ok = true;
    content = block?.kind === "chart"
      ? isBodyChart(block.chart) ? bodyChartReply(block.chart, bodyByWeek(block))
        : block.chart === "weight_trend" ? "Here is your weight trend."
        : block.chart === "kcal_week" ? `Here are your calories by ${trendByWeek(block) ? "week (daily averages)" : "logged day"}.`
        : block.chart === "macros_trend" ? `Here are your protein, carbs and fat by ${trendByWeek(block) ? "week (daily averages)" : "logged day"}.`
        : "Here are today's macros."
      : ((hydrated.data as { message?: string }).message ?? content);
  } catch (error) {
    logErr("coach chart fast path failed", error);
    if (error instanceof HttpError && error.status === 403) content = error.message;
  }
  return fastOutcome({ content, messages: "full", provenance: JEV_INTENT, intent: intentResult.intent, bodyIntent: undefined,
    intentMs: intent.intentMs, groundMs: Date.now() - started, calls: [{ name: "show_chart", ok }], toolsUsed: ["show_chart"],
    blocks: validatedBlocks(block), fastPath: true, ok, reason: ok ? "none" : "grounding", recordIntent: intent.recordIntent });
}

async function suggestionFastPath(turn: OpenTurn, kit: TurnKit, intent: IntentRead, suggestionArgs: SuggestionArgs, validatedArgs: unknown): Promise<TurnOutcome> {
  const { userId, newId } = turn, started = Date.now();
  const base = { provenance: intent.structuredPlan ? BY_APP : JEV_INTENT, intent: "suggest_options" as const,
    intentMs: intent.intentMs, toolsUsed: ["suggest_options"], recordIntent: intent.recordIntent };
  try {
    const result = await inTime(turn, kit, () => kit.executors.suggest_options(userId, validatedArgs));
    const groundMs = Date.now() - started;
    if (suggestionArgs.kind === "recipe" && !Array.isArray(result)) {
      const found = result as RecipeSuggestionResult;
      return fastOutcome({ ...base, messages: "full", groundMs, calls: [{ name: "suggest_options", ok: true }],
        blocks: validatedBlocks(hydrateRecipeResults(newId(), found)), fastPath: true, ok: true, reason: "none",
        content: found.candidates.length ? `I found ${found.candidates.length} complete recipe${found.candidates.length === 1 ? "" : "s"} to review.`
          : found.noResultReasons[0] ?? "No complete recipe matched this request." });
    }
    const suggestionResult = Array.isArray(result) ? result as SuggestionResult : [], composed = [...suggestionResult];
    const rules = !composed.length ? undefined : (await judgeUnderRules({ client: turn.client, userId, reading: kit.rulesReading,
      now: turn.now, deadlineAt: turn.replyDeadlineAt, judge: async () => undefined, cards: composed })).rules;
    return fastOutcome({ ...base, messages: "full", groundMs, calls: [{ name: "suggest_options", ok: true }], composed,
      blocks: validatedBlocks(hydrateFoodIdeas(newId(), composed)), rules, fastPath: true, ok: true, reason: "none",
      content: fastSuggestionReply(suggestionArgs.kind, suggestionArgs.fitRemaining, suggestionResult) });
  } catch (error) {
    logErr("coach suggestion fast path failed", error);
    return fastOutcome({ ...base, content: SUGGEST_RETRY_MESSAGE, messages: "plain", groundMs: Date.now() - started,
      calls: [{ name: "suggest_options", ok: false }], ok: false, reason: "grounding" });
  }
}
