"use client";
import { ACTION_TIMEOUT_REASON, MAYBE_DONE_REASON, UNDO_TIMEOUT_REASON, type UndoToken } from "@/lib/coach/apply-client";
import type { CoachAction } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { isSupplementStep, periodStep } from "@/lib/coach/actions/routine-change";
import { parseRoutineExclusions } from "@/lib/coach/routine-exclusions";
import { placeOf } from "@/lib/coach/actions/plan-lines";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/food-lists";
import { normalizeFoodName } from "@/lib/foods/normalize";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { questionOnly } from "@/lib/coach/source";
import type { ComposedMeal } from "@/lib/coach/compose";
import { carriedCode, failureCode } from "@/lib/coach/turn-error";
import type { CachedAction } from "@/lib/coach-client";
import type { CoachDraft, CoachSuggestion, CoachTurnResponse } from "@/lib/coach/types";
import { ASSISTANT_NAME } from "@/lib/brand";
import { formatRetryDuration, formatUserError } from "@/lib/errors/user-message";
import { localIsoDate } from "@/lib/settings/date";
import type { Provenance } from "@/lib/types";

export const COMPOSER_OFFLINE_COPY = `${ASSISTANT_NAME} needs a connection`;
export const COACH_UNAVAILABLE_COPY = `${ASSISTANT_NAME} is unavailable right now. Try again in a minute.`;
export const SUPERSEDED_COPY = "A newer change replaced it.";
export const asksAboutAnotherConversation = (text: string) =>
  /\b(?:other|another|different|previous|earlier|past|last)\s+(?:one\s+)?(?:chat|conversation|thread)\b/i.test(questionOnly(text));
export function localDate(tz: string, at: Date = new Date()): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at); }
  catch { return localIsoDate(at); }
}
export function clockNow(tz: string, at: Date = new Date()): string {
  try { return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at); }
  catch { return at.toISOString().slice(11, 16); }
}

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; seq: number; pending?: boolean; provenance?: Provenance };
export type ChatAction = CachedAction;
export type SourcedMeal = ComposedMeal & { sourceMessageId?: string | null; sourceIndex?: number };
export type ChatState = {
  threadId: string | null; messages: ChatMessage[]; suggestions: CoachSuggestion[]; draft: CoachDraft | null;
  typing: boolean; error: string | null; retryable: boolean; errorCode?: string | null;
  pendingText: string; composerDisabled: boolean; actions: ChatAction[]; pendingMessageId: string | null;
  composed: SourcedMeal[]; rulesByMessage?: Readonly<Record<string, RulesStamp>>;
};
type TurnResponse = Omit<CoachTurnResponse, "composed"> & { composed?: ComposedMeal | ComposedMeal[] | null };
type ErrorEvent = { status: number; code: string; message: string; retryAfterSeconds?: number | null; messageId?: string };
export type ChatEvent =
  | { type: "reset" | "attachment_retry" }
  | { type: "send"; messageId: string; text: string }
  | ({ type: "attachment_error"; messageId: string } & Omit<ErrorEvent, "messageId">)
  | { type: "turn"; response: TurnResponse }
  | ({ type: "error" } & ErrorEvent)
  | { type: "connection"; online: boolean }
  | { type: "restore"; messages: ChatMessage[]; actions?: ChatAction[] }
  | { type: "action_applied"; actionId: string; token?: UndoToken; nutritionUnchecked?: true; notices?: string[] }
  | { type: "action_failed"; actionId: string; reason: string; askConfirm?: true }
  | { type: "action_undo_started" | "action_undo_waiting" | "action_retry" | "action_dismiss"; actionId: string }
  | { type: "action_confirm"; actionId: string; named?: readonly string[] }
  | { type: "action_undone"; actionId: string; already?: true; note?: string }
  | { type: "compose_action"; action: CoachAction; messageId: string | null; cardIndex?: number };

export const initialChatState = (threadId: string | null): ChatState => ({
  threadId, messages: [], suggestions: [], draft: null, typing: false, error: null, errorCode: null,
  retryable: false, pendingText: "", composerDisabled: false, actions: [], composed: [], pendingMessageId: null,
});
const arrivalStatus = (action: CoachAction): "proposed" | "pending" => (needsConfirmation(action) ? "proposed" : "pending");
const LIST_KINDS: ReadonlySet<string> = new Set(LIST_MARK_KINDS);
/** What an action marks or, when it waits for a tap, what it would set. */
function targetsOf(a: CoachAction): string[] {
  if (LIST_KINDS.has(a.kind)) return [normalizeFoodName((a as { name: string }).name)];
  if (!needsConfirmation(a) || mealsOf(a).length || a.kind === "log_meal") return [];
  if (a.kind === "set_day_type") return a.dates.map(d => `:day-type:${d}`);
  if (a.kind === "move_workout") return a.moves.map(m => `:move:${a.everyWeek ? "weekly" : "once"}:${m.from}`);
  if (a.kind === "routine_change" && (a.step === "pickup" || a.step === "remove_pickup"))
    return [`:pickup:${a.date}:${a.name.toLowerCase()}`];
  if (a.kind === "routine_change" && (a.step === "taken" || a.step === "untaken"))
    return [`:taken:${a.date}:${a.name.toLowerCase()}`];
  if (a.kind === "routine_change" && (a.step === "active" || a.step === "stopped" || a.step === "planned"))
    return [`:status:${a.date}:${a.name.toLowerCase()}`];
  if (a.kind === "routine_change" && periodStep(a.step))
    return [":temporary"];
  if (a.kind === "routine_change" && ["easy", "short", "rest", "usual"].includes(a.step))
    return [`:workout-mode:${a.date}`];
  if (a.kind === "routine_change" && a.step === "move")
    return [`:workout-move:${a.date}`];
  if (a.kind === "change_exercises" || a.kind === "routine_change") return [];
  const fields = Object.keys(a).filter((k) => !["kind", "actionId", "flagged", "reviewWithRoutine"].includes(k) && (a as Record<string, unknown>)[k] !== undefined);
  return a.kind === "set_targets" ? (a.dayType === "both" ? ["training", "rest"] : [a.dayType]).flatMap((day) => fields.map((f) => `:${day}:${f}`)) : fields.map((f) => `:profile:${f}`);
}
type Meal = { date: string; slot: string };
const PLANS: ReadonlySet<string> = new Set(["plan_meals", "set_slot_meal"]), CHANGES: ReadonlySet<string> = new Set(["add_slot_item", "remove_slot_item", "set_slot_item", "skip_slot", "restore_slot"]);
/** The meals that an action plans or changes, at once or after its tap. A mark, a log and a time change none of their foods. */
function mealsOf(a: CoachAction): Meal[] {
  if (a.kind === "plan_meals") return a.meals;
  if (a.kind === "set_slot_meal") return (a.dates ?? [a.from ?? a.date]).flatMap((date) => (date ? [{ date, slot: a.slot }] : []));
  return CHANGES.has(a.kind) ? [a as unknown as Meal] : [];
}
const mealKey = (m: Meal) => `${m.date} ${m.slot}`;
const SAID = "left out here, because you changed it after this.", LOST_REASON = "That action may not have finished. Try again.";
const MAYBE = "This may be saved already.", ASK_AGAIN = ", so ask for the others again.", LOOK_FIRST = ". Look on Today before you ask for the others again.";
/** When nobody knows how its try ended, the other days can be there already. */
const closedReason = (reason: string | undefined, places: string) => reason === LOST_REASON || reason === MAYBE_DONE_REASON
  ? `${MAYBE} You changed ${places} after this${LOOK_FIRST}` : [reason, `You changed ${places} after this${ASK_AGAIN}`].filter(Boolean).join(" ");
/** "Make Monday salmon" after a week that still waits: its tap would take the salmon away again. Only once the salmon is saved, or a failure would lose both.
 *  A week that failed has no Retry from then on: a part of it can be saved, and the note of its try holds all of its meals. */
function withoutMeals(entries: ChatAction[], done: ChatAction): ChatAction[] {
  const changed = new Set(mealsOf(done.action).map(mealKey)), at = entries.findIndex((e) => e.action.actionId === done.action.actionId);
  const kept = (m: Meal) => !changed.has(mealKey(m)), together = (e: ChatAction) => done.messageId !== null && e.messageId === done.messageId;
  return !changed.size ? entries : entries.map((e, i): ChatAction => {
    const a = e.action, own = mealsOf(a), gone = own.filter((m) => !kept(m)), open = e.status === "proposed" || (e.status === "failed" && !e.token && !e.closed);
    if (!(i < at || together(e)) || !open || !gone.length || !PLANS.has(a.kind)) return e;
    // "Chicken on all days, but salmon on Tuesday" is two cards that wait. The tap on the first one does not answer the second.
    if (gone.length === own.length) return together(e) && needsConfirmation(done.action) && (i > at || mealsOf(done.action).length > own.length) ? e : { ...e, status: "dismissed", reason: SUPERSEDED_COPY };
    const places = gone.map(placeOf).join("; ");
    if (e.status === "failed") return { ...e, closed: true, reason: closedReason(e.reason, places) };
    return { ...e, reason: [e.reason, `${places}: ${SAID}`].filter(Boolean).join(" "), action: a.kind === "plan_meals" ? { ...a, meals: a.meals.filter(kept) } : { ...a, dates: own.filter(kept).map((m) => m.date) } as CoachAction };
  });
}
/** "Make it 200 g" after a log that still waits: one tap on each would log the same food twice. Oats at 08:00 and oats at 20:00 are two logs. */
function loggedAgain(a: Extract<CoachAction, { kind: "log_meal" }>, incoming: readonly CoachAction[]): boolean {
  const foods = new Set(incoming.flatMap((b) => b.kind === "log_meal" && b.date === a.date && b.slot === a.slot && (!a.at || !b.at || a.at === b.at) ? b.items.map((i) => i.foodRefId) : []));
  return a.items.every((i) => foods.has(i.foodRefId));
}
/** A newer one that waits too takes the place of an older one, when it sets all of it. Else the person would lose the rest: "2,300 on training days", then "2,000 on rest days". */
const supersede = (entries: ChatAction[], incoming: readonly CoachAction[], userText = ""): ChatAction[] => {
  // A proposed ingredient edit cannot replace another ingredient or the whole lunch.
  const keys = (a: CoachAction) => {
    if (a.kind === "skip_slot" || a.kind === "restore_slot") return [`:skip:${mealKey(a)}`];
    if (CHANGES.has(a.kind)) return [];
    return [...targetsOf(a), ...mealsOf(a).map(mealKey)];
  };
  const now = new Set(incoming.filter((a) => !mealsOf(a).length || needsConfirmation(a)).flatMap(keys));
  const incomingDayTypes = new Set(incoming.flatMap((a) => a.kind === "set_day_type" ? a.dates : []));
  const incomingCombinedRestDates = new Set(incoming.flatMap((a) => a.kind === "routine_change" && a.step === "rest" && !a.keepMeals ? [a.date] : []));
  const ex = userText ? parseRoutineExclusions(userText) : null;
  const withdrawnByUser = (a: CoachAction) => {
    if (!ex) return false;
    const isWorkout = a.kind === "move_workout" || a.kind === "change_exercises" || (a.kind === "routine_change" && !isSupplementStep(a.step));
    const isMeal = a.kind === "set_day_type" || a.kind === "set_targets" || mealsOf(a).length > 0;
    const isSupp = a.kind === "routine_change" && isSupplementStep(a.step);
    return ex.explicitNoChanges
      || (ex.noWorkout && isWorkout)
      || (ex.noMeals && isMeal)
      || (ex.noSupplements && isSupp)
      || (ex.hasGym && a.kind === "routine_change" && a.step === "away");
  };
  const replaced = (a: CoachAction) => {
    if (withdrawnByUser(a)) return true;
    if (a.kind === "routine_change" && a.step === "rest" && !a.keepMeals && incomingDayTypes.has(a.date)) return true;
    if (a.kind === "set_day_type" && a.dates.length > 0 && a.dates.every((d) => incomingCombinedRestDates.has(d))) return true;
    const own = keys(a);
    return a.kind === "log_meal" ? loggedAgain(a, incoming) : own.length > 0 && own.every((k) => now.has(k));
  };
  return entries.map((e): ChatAction => {
    const open = e.status === "proposed" || (e.status === "failed" && !e.token && !e.closed);
    return open && replaced(e.action) ? { ...e, status: "dismissed", reason: SUPERSEDED_COPY } : e;
  });
};
const patchAction = (state: ChatState, actionId: string, fn: (e: ChatAction) => ChatAction): ChatState => {
  const entry = state.actions.find((e) => e.action.actionId === actionId);
  if (!entry) return state;
  const next = fn(entry);
  return next === entry ? state : { ...state, actions: state.actions.map((e) => (e === entry ? next : e)) };
};
const errorCopy = (event: ErrorEvent) => event.status === 429 && event.retryAfterSeconds
  ? `${event.retryAfterSeconds >= 3600 ? `You have used today's turns with ${ASSISTANT_NAME}` : `That is enough turns with ${ASSISTANT_NAME} for now`}. Try again in ${formatRetryDuration(event.retryAfterSeconds)}.`
  : formatUserError({ status: event.status || null, code: event.code, message: event.message, retryAfterSeconds: event.retryAfterSeconds, subject: ASSISTANT_NAME });
function applyError(state: ChatState, event: ErrorEvent, keepOnRetry: boolean): ChatState {
  const retryable = (event.status === 0 || event.status === 503) && event.code !== "nous_unconfirmed";
  return {
    ...state, typing: false, retryable, errorCode: failureCode(state.errorCode, event.code), error: errorCopy(event),
    ...(keepOnRetry ? {} : { pendingMessageId: retryable ? event.messageId ?? null : null }),
    messages: keepOnRetry && retryable ? state.messages : state.messages.filter((m) => m.id !== event.messageId),
  };
}

export function nextChatState(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "reset": return { ...initialChatState(null), composerDisabled: state.composerDisabled };
    case "send": return {
      ...state, typing: true, error: null, retryable: false,
      errorCode: carriedCode(state.pendingMessageId, state.errorCode, event.messageId),
      pendingText: event.text, pendingMessageId: event.messageId,
      messages: [...state.messages, { id: event.messageId, role: "user", content: event.text, seq: (state.messages.at(-1)?.seq ?? 0) + 1, pending: true }],
    };
    case "attachment_retry": return { ...state, typing: true, error: null, retryable: false, errorCode: carriedCode(state.pendingMessageId, state.errorCode, state.pendingMessageId) };
    case "attachment_error": return applyError(state, event, true);
    case "error": return applyError(state, event, false);
    case "turn": {
      const fromServer = event.response.messages.map((m) => ({ ...m, pending: false }));
      const ids = new Set(fromServer.map((m) => m.id)), messageId = fromServer.findLast((m) => m.role === "assistant")?.id ?? null;
      const userTurnText = fromServer.findLast((m) => m.role === "user")?.content ?? state.pendingText ?? "";
      const incoming = new Set(event.response.actions.map((a) => a.actionId)), prior = new Map(state.actions.map((e) => [e.action.actionId, e]));
      const fresh = event.response.actions.filter((a) => !prior.has(a.actionId)), { rules } = event.response;
      const list = event.response.composed == null ? [] : Array.isArray(event.response.composed) ? event.response.composed : [event.response.composed];
      return {
        ...state, threadId: event.response.threadId, typing: false, pendingText: "", pendingMessageId: null, error: null, errorCode: null, retryable: false,
        messages: [...state.messages.filter((m) => !ids.has(m.id) && !m.pending), ...fromServer],
        suggestions: event.response.suggestions, draft: event.response.draft,
        actions: [...supersede(state.actions.filter((e) => !incoming.has(e.action.actionId)), fresh, userTurnText),
          ...event.response.actions.map((action): ChatAction => prior.get(action.actionId) ?? {
            action, status: arrivalStatus(action), messageId, ...(event.response.fastPath ? { fastPath: true } : {}), ...(rules ? { rules } : {}),
          })],
        ...(rules && messageId ? { rulesByMessage: { ...state.rulesByMessage, [messageId]: rules } } : {}),
        composed: list.map((meal, index): SourcedMeal => ({ ...meal, sourceMessageId: messageId, sourceIndex: index })),
      };
    }
    case "connection": {
      // A failed turn's own error outlives a signal drop: its Try again reuses the message ID, so the server can replay the first
      // send. The code stays too: a retry still on its way keeps "may have saved" from the try before it.
      const turnError = state.error === COMPOSER_OFFLINE_COPY ? null : state.error;
      return { ...state, composerDisabled: !event.online, error: turnError ?? (event.online ? null : COMPOSER_OFFLINE_COPY) };
    }
    case "restore": return {
      ...state, messages: event.messages,
      actions: event.actions?.map((e): ChatAction =>
        e.status === "pending" ? { ...e, status: "failed", reason: LOST_REASON }
          : e.closed && e.reason?.startsWith(ACTION_TIMEOUT_REASON) ? { ...e, reason: e.reason.replace(ACTION_TIMEOUT_REASON, MAYBE).replace(ASK_AGAIN, LOOK_FIRST) }
          : e.status === "undoing" ? { ...e, status: "failed", reason: "That undo may not have finished. Try again." } : e) ?? state.actions,
    };
    case "action_applied": {
      const next = patchAction(state, event.actionId, (e) => ({ ...e, status: "applied", token: event.token, reason: undefined, closed: undefined, nutritionUnchecked: event.nutritionUnchecked, notices: event.notices }));
      const done = next.actions.find((e) => e.action.actionId === event.actionId);
      return done ? { ...next, actions: withoutMeals(next.actions, done) } : next;
    }
    case "action_failed": return patchAction(state, event.actionId, (e) => {
      if (e.status === "dismissed") return e; // A newer change took its place while it was saved, so there is nothing to try again.
      if (e.closed) return { ...e, reason: e.reason?.replace(ACTION_TIMEOUT_REASON, event.reason) }; // A slow save that ends after the newer change.
      if (!event.askConfirm) return { ...e, status: "failed", reason: event.reason };
      const { confirmed: _c, named: _n, ...rest } = e;
      return { ...rest, status: "proposed", reason: event.reason };
    });
    case "action_undo_started": return patchAction(state, event.actionId, (e) => (e.status === "applied" && e.token ? { ...e, status: "undoing", reason: undefined } : e));
    case "action_undo_waiting": return patchAction(state, event.actionId, (e) => (e.status === "undoing" ? { ...e, reason: UNDO_TIMEOUT_REASON } : e));
    case "action_retry": return patchAction(state, event.actionId, (e) => (e.status === "failed" && !e.token && !e.closed ? { ...e, status: e.confirmed ? "pending" : arrivalStatus(e.action), reason: undefined } : e));
    case "action_confirm":
    case "action_dismiss": return patchAction(state, event.actionId, (e) => (e.status !== "proposed" ? e : event.type === "action_confirm" ? { ...e, status: "pending", confirmed: true, ...(event.named ? { named: event.named } : {}) } : { ...e, status: "dismissed" }));
    case "action_undone": return patchAction(state, event.actionId, (e) => { const { token: _t, reason: _r, ...rest } = e; return { ...rest, status: "undone", already: event.already, ...(event.note ? { reason: event.note } : {}) }; });
    case "compose_action": {
      if (state.actions.some((e) => e.action.actionId === event.action.actionId)) return state;
      const card = event.cardIndex === undefined ? undefined : state.composed[event.cardIndex];
      const source = card?.sourceMessageId && typeof card.sourceIndex === "number" ? { messageId: card.sourceMessageId, cardIndex: card.sourceIndex } : undefined;
      const rules = event.messageId ? state.rulesByMessage?.[event.messageId] : undefined;
      return {
        ...state, composed: event.cardIndex === undefined ? state.composed : state.composed.filter((_, i) => i !== event.cardIndex),
        actions: [...supersede(state.actions, [event.action]), { action: event.action, status: arrivalStatus(event.action), messageId: event.messageId, ...(source ? { source } : {}), ...(rules ? { rules } : {}) }],
      };
    }
    default: return state;
  }
}
