/** Runs one batch of read-only tool calls in parallel and applies outcomes in requested order. */
import { hydrateResolvedTool, isDirectBlockTool, runDirectBlockTool } from "@/lib/coach/blocks";
import { joinEvents, MAX_EVENTS } from "@/lib/coach/blocks/calendar-events";
import type { ComposedMeal } from "@/lib/coach/compose";
import { validateToolCall, type ArgIssue, type ToolResult } from "@/lib/coach/dispatch";
import { renderToolResult, wrapUntrusted } from "@/lib/coach/envelope";
import type { DraftResult, FoodHit } from "@/lib/coach/executors";
import { lookupSourcesOf } from "@/lib/coach/lookup-sources";
import { recordFoodHits } from "@/lib/server/coach-turn/food-evidence";
import { filterRecipeMeal, recipeToolResult } from "@/lib/coach/recipe-policy";
import { lookupTool, type ToolName } from "@/lib/coach/registry";
import { collectComposed } from "@/lib/coach/turn";
import { planRead } from "@/lib/coach/plan-report";
import { catalogReviewIntent } from "@/lib/coach/catalog-review";
import type { UiBlock } from "@/lib/coach/ui-blocks";
import { HttpError } from "@/lib/server/auth";
import { logErr } from "@/lib/server/coach-helpers";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { ModelEnv, ModelState } from "@/lib/server/coach-turn/model-state";
import { validatedBlocks } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

const GENERIC_TOOL_FAILURE = "that lookup failed";
const MAX_INVALID_CALLS = 2;
const SLOT_BUSY: Record<string, string> = {
  show_chart: "This reply has a chart, a post or products already, so this chart was not shown.",
  show_card: "Another card holds this reply's one slot, so this card was not shown.",
  calendar_card: "Another card holds this reply's one slot, so the events were not shown.",
  show_photos: "Another card holds this reply's one slot, so the photos were not shown.",
  draft_post: "Another card holds this reply's one slot, so the post was not shown.",
  find_products: "Another card holds this reply's one slot, so the products were not shown.",
  gut_checkin: "Another card holds this reply's one slot, so the check-in card was not shown.",
};
const EVENTS_FULL = `The card holds at most ${MAX_EVENTS} events, so none of these were added. Say so, or leave some out and send all events again in one call.`;
/** They asked for this card by name, so a chart does not take its place. */
const ASKED_FOR: ReadonlySet<string> = new Set(["post_draft", "products", "calendar_events"]);
type ToolOutcome =
  | { kind: "invalid"; name: string; error: string; issues?: ArgIssue[] }
  | { kind: "failed"; name: string; message: string; errorName: string; status?: number }
  | { kind: "ok"; name: string; data: unknown; resolvedData: unknown; persistResult: boolean; block: UiBlock | null };

async function runTool(turn: OpenTurn, kit: TurnKit, env: ModelEnv, state: ModelState, call: { name: string; args: unknown }): Promise<ToolOutcome> {
  const validated = validateToolCall(call.name, call.args);
  if (!validated.ok) return { kind: "invalid", name: call.name, error: validated.error, issues: validated.issues };
  const name = validated.tool.name;
  const reviewIntent = name === "search_foods" ? catalogReviewIntent(turn.question, (validated.args as { query: string }).query) : null;
  if (reviewIntent) validated.args = { ...(validated.args as object), intent: reviewIntent };
  try {
    if (isDirectBlockTool(name)) {
      const started = Date.now(), hydrated = await runDirectBlockTool(name, validated.args, env.blockContext);
      state.groundMs += Date.now() - started;
      return { kind: "ok", name, data: hydrated.data, resolvedData: undefined, persistResult: hydrated.block !== null, block: hydrated.block };
    }
    const execArgs = name === "search_foods" ? { ...(validated.args as object), limit: Math.min(11, ((validated.args as { limit?: number }).limit ?? 5) + 1) } : validated.args;
    // Preserve the existing tool contract. Resolve preparation time from the
    // supplied meal wish and the person's own request, preferring their limit.
    const meal=execArgs as {kind?:string;wish?:string};
    const minutes=(text:string)=>Number(text.match(/\b(\d{1,3})[ -]*(?:min(?:ute)?s?|mins?)\b/i)?.[1]??0);
    const cap=minutes(turn.question)||minutes(meal.wish??"");
    const quick=name==="suggest_options"&&meal.kind==="meal"&&(cap>0||/\b(?:quick|fast|speedy)\b/i.test(meal.wish??""));
    const request = quick ? { ...(execArgs as object), maxMinutes: Math.min(cap||20,60), plateTitles: true, novelty: true, date: turn.today } : execArgs;
    const raw = await kit.executors[name as ToolName](turn.userId, request), started = Date.now();
    const recipe = name === "compose_meal"
      ? await filterRecipeMeal(turn.userId, raw as ComposedMeal, kit.profile, { acceptAllowedGrounding: turn.deps.ports?.compose !== undefined }) : null;
    const resolvedData = recipe ? recipe.meal : raw;
    const hydrated = recipe?.meal === null ? { block: null, data: { ok: true, block: "food_ideas", ideas: [] } }
      : hydrateResolvedTool(name, quick ? request : validated.args, resolvedData, env.blockContext);
    state.groundMs += Date.now() - started;
    return { kind: "ok", name, resolvedData, block: hydrated.block,
      data: recipe ? recipeToolResult(hydrated.data, recipe.refusals) : hydrated.data,
      persistResult: hydrated.block !== null || (recipe?.refusals.length ?? 0) > 0 };
  } catch (e) {
    logErr("coach tool failed", e);
    return { kind: "failed", name, message: e instanceof HttpError ? e.message : GENERIC_TOOL_FAILURE,
      errorName: e instanceof Error ? e.name : "UnknownError", ...(e instanceof HttpError ? { status: e.status } : {}) };
  }
}

function refusal(state: ModelState, call: { name: string; args: unknown }): ToolOutcome | null {
  const tool = lookupTool(call.name);
  if (!tool) return null;
  const runs = state.toolRuns[call.name] ??= { ran: 0, invalid: 0 };
  if (runs.ran >= tool.maxCallsPerTurn) {
    return { kind: "invalid", name: call.name, error: `already called ${call.name} ${runs.ran} time${runs.ran === 1 ? "" : "s"} this turn; answer with what you have` };
  }
  if (runs.invalid >= MAX_INVALID_CALLS) {
    return { kind: "invalid", name: call.name, error: `already called ${call.name} with bad arguments twice this turn; ask the person for what is missing instead` };
  }
  if (validateToolCall(call.name, call.args).ok) runs.ran += 1; else runs.invalid += 1;
  return null;
}

/** `before`: what earlier steps put there. */
function attachBlock(state: { blocks: UiBlock[] }, block: UiBlock | null | undefined, before: readonly UiBlock[]): boolean {
  const events = state.blocks.find((b) => b.kind === "calendar_events"), next = block?.kind === "calendar_events" && events?.kind === "calendar_events" && !before.includes(events) ? joinEvents(events, block) : block;
  // A post holds the photos to choose from. A new text, a new search or new events take the place of the ones before.
  const held = state.blocks.filter((b) => !(next?.kind === "post_draft" && b.kind === "photos") && !(b.kind === next?.kind && ASKED_FOR.has(b.kind)));
  if (!next || (held.length > 0 && !(next.kind === "chart" && !held.some((c) => c.kind === "chart" || ASKED_FOR.has(c.kind))))) return false;
  const validated = validatedBlocks(next);
  if (!validated.length) return false;
  state.blocks = validated;
  return true;
}

export async function runToolBatch(turn: OpenTurn, kit: TurnKit, env: ModelEnv, state: ModelState, calls: { name: string; args: unknown }[]): Promise<"applied" | "late"> {
  state.used += calls.length;
  const batch = calls.map((call) => ({ call, refused: refusal(state, call) }));
  const outcomes = await beforeDeadline(
    () => Promise.all(batch.map(({ call, refused }) => refused ? Promise.resolve(refused) : runTool(turn, kit, env, state, call))),
    turn.realStartedAt + kit.wallClockBudgetMs);
  if (outcomes === LATE) { kit.turnAbort.abort(); state.step = { kind: "abort", reason: "wall_clock" }; return "late"; }
  const before = state.blocks;
  for (const o of outcomes) {
    if (o.kind === "invalid") {
      state.toolCalls.push({ name: o.name, ok: false, error: o.error,
        failure: o.issues ? { kind: "invalid_args", args: o.issues } : lookupTool(o.name) ? { kind: "refused" } : { kind: "unknown_tool" } });
      state.transcript.push(renderToolResult({ name: o.name as ToolName, ok: false, error: o.error }));
      continue;
    }
    const { name } = o;
    if (!state.toolsUsed.includes(name)) state.toolsUsed.push(name);
    if (o.kind === "failed") {
      state.toolCalls.push({ name, ok: false, error: o.message,
        failure: { kind: "threw", errorName: o.errorName, ...(o.status !== undefined ? { status: o.status } : {}) } });
      if (name === "suggest_options" && o.message !== GENERIC_TOOL_FAILURE) state.suggestMessage = o.message;
      state.transcript.push(renderToolResult({ name: name as ToolName, ok: false, error: o.message }));
      continue;
    }
    const attached = attachBlock(state, o.block, before);
    const full = name === "calendar_card" && state.blocks.some((b) => b.kind === "calendar_events");
    const data = o.block && !attached && SLOT_BUSY[name] ? { available: false, message: full ? EVENTS_FULL : SLOT_BUSY[name] } : o.data;
    state.toolCalls.push(o.persistResult ? { name, ok: true, result: data } : { name, ok: true });
    const internal = o.resolvedData ?? data;
    if (name === "get_plan") { const read = planRead(internal); if (read) state.planReads.push(read); }
    if (name === "get_shopping") state.shopping = internal;
    if (name === "get_busy_times") state.busyDays.push(...((internal as { days?: { date: string }[] } | null)?.days ?? []).map((day) => day.date));
    if (name === "draft_log_entry") state.draft = (internal as DraftResult).draft;
    if (name === "lookup") state.lookupSources = [...state.lookupSources, ...lookupSourcesOf(internal)];
    if (!(name === "compose_meal" && o.resolvedData === null)) state.composed = collectComposed(state.composed, name, internal);
    if (name === "suggest_options") {
      const msg = Array.isArray(internal) ? (internal as unknown[] & { message?: unknown }).message : null;
      state.suggestMessage = typeof msg === "string" && msg.trim() ? msg : null;
    }
    if (name === "get_entries") {
      for (const e of (internal as { entryId?: string; name?: string; at?: string }[]) ?? []) {
        if (e.entryId) state.seenEntries.set(e.entryId, `${e.name ?? "an entry"} at ${e.at ?? "?"}`);
      }
    }
    if (name === "search_foods") recordFoodHits(state.evidence, internal as FoodHit[]);
    state.transcript.push(renderToolResult({ name: name as ToolName, ok: true, data: wrapUntrusted(data) } as ToolResult));
  }
  return "applied";
}
