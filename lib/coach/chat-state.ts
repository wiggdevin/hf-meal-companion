"use client";

/**
 * The coach screen's turn loop as a PURE reducer, beside the component so it can be tested
 * without a React renderer (@testing-library/react is not installed). Split out of
 * components/CoachChat.tsx by T6 §6, and unchanged apart from §4's composed-meal card.
 */

import { UNDO_TIMEOUT_REASON, type UndoToken } from "@/lib/coach/apply-client";
import type { CoachAction } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/food-lists";
import { normalizeFoodName } from "@/lib/foods/normalize";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import type { ComposedMeal } from "@/lib/coach/compose";
import { carriedCode, failureCode } from "@/lib/coach/turn-error";
import type { CachedAction } from "@/lib/coach-client";
import type { CoachDraft, CoachSuggestion, CoachTurnResponse } from "@/lib/coach/types";
import { ASSISTANT_NAME } from "@/lib/brand";
import { formatRetryDuration, formatUserError } from "@/lib/errors/user-message";
import { localIsoDate } from "@/lib/settings/date";
import type { Provenance } from "@/lib/types";

export const COMPOSER_OFFLINE_COPY = `${ASSISTANT_NAME} needs a connection`;
/** The coach is off (COACH_ENABLED, lib/capabilities.ts): the /coach card and the dock say the same. */
export const COACH_UNAVAILABLE_COPY = `${ASSISTANT_NAME} is unavailable right now. Try again in a minute.`;

/** A cross-chat question needs an explicit source instead of a guessed conversation. */
export function asksAboutAnotherConversation(text: string): boolean {
  return /\b(?:other|another|different|previous|earlier|past|last)\s+(?:one\s+)?(?:chat|conversation|thread)\b/i.test(text);
}

/** Their local date and their clock, for the actions the composed card's buttons emit (T6 §4). */
export function localDate(tz: string, at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA",
      { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch { return localIsoDate(at); }
}

export function clockNow(tz: string, at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB",
      { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  } catch { return at.toISOString().slice(11, 16); }
}

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string;
  seq: number; pending?: boolean;
  /** An assistant message's provenance (lib/types.ts `Provenance`); absent on a legacy row. */
  provenance?: Provenance };

export type ChatAction = CachedAction;

export type ChatState = {
  threadId: string | null; messages: ChatMessage[]; suggestions: CoachSuggestion[];
  draft: CoachDraft | null; typing: boolean; error: string | null; retryable: boolean;
  /** JA-009: typed error code for the active turn error, when any. */
  errorCode?: string | null;
  pendingText: string; composerDisabled: boolean; actions: ChatAction[];
  /**
   * The messageId of the turn a retryable error is for. Retry sends it again, so a turn the server
   * saved after the phone gave up is replayed, not answered twice (Sol review, 2026-09-23).
   */
  pendingMessageId: string | null;
  /** T6 §4: the meal `compose_meal` built this turn, if any. */
  composed: SourcedMeal[];
  /** JG-002: the rules stamp of each reply answered on this screen, for an action tapped on its cards. */
  rulesByMessage?: Readonly<Record<string, RulesStamp>>;
};

/**
 * A card as the turn delivered it, with where it lives in the saved assistant message (its
 * position in `tool_calls.composed`). Cards leave `composed` as they are tapped, so the position in
 * this list is not that index; the stamp is (review t4r10 #2).
 */
export type SourcedMeal = ComposedMeal & { sourceMessageId?: string | null; sourceIndex?: number };

type TurnResponse = Omit<CoachTurnResponse, "composed"> & {
  /** One card is the legacy `compose_meal` wire shape; suggestions carry a list. */
  composed?: ComposedMeal | ComposedMeal[] | null;
};

export type ChatEvent =
  | { type: "reset" }
  | { type: "send"; messageId: string; text: string }
  | { type: "attachment_retry" }
  | { type: "attachment_error"; status: number; code: string; message: string;
      retryAfterSeconds?: number | null; messageId: string }
  | { type: "turn"; response: TurnResponse }
  | { type: "error"; status: number; code: string; message: string; retryAfterSeconds?: number | null;
      messageId?: string }
  | { type: "connection"; online: boolean }
  | { type: "restore"; messages: ChatMessage[]; actions?: ChatAction[] }
  | { type: "action_applied"; actionId: string; token?: UndoToken; nutritionUnchecked?: true; notices?: string[] }
  /** `askConfirm`: the apply found the action gated after all; it goes back to the user (F-119). */
  | { type: "action_failed"; actionId: string; reason: string; askConfirm?: true }
  | { type: "action_undo_started"; actionId: string }
  | { type: "action_undo_waiting"; actionId: string }
  | { type: "action_undone"; actionId: string; already?: true }
  | { type: "action_retry"; actionId: string }
  /** The user tapped Confirm / Dismiss on a proposed (gated) action. */
  | { type: "action_confirm"; actionId: string }
  | { type: "action_dismiss"; actionId: string }
  /**
   * A coach action the user tapped in the UI: a composed card (`cardIndex` names which one, and it
   * leaves the screen) or a transcript block such as `food_ideas` (no `cardIndex`; the block hides
   * its own card). Every UI-originated action enters the ledger here, so it gets the same
   * pending/applied/failed card, Undo and Retry as any other, and one actionId is queued once.
   */
  | { type: "compose_action"; action: CoachAction; messageId: string | null; cardIndex?: number };

export function initialChatState(threadId: string | null): ChatState {
  return {
    threadId, messages: [], suggestions: [], draft: null, typing: false, error: null,
    errorCode: null,
    retryable: false, pendingText: "", composerDisabled: false, actions: [], composed: [],
    pendingMessageId: null,
  };
}

/** A new ledger entry: a gated kind waits for Confirm, every other kind applies at once. */
const arrivalStatus = (action: CoachAction): "proposed" | "pending" =>
  needsConfirmation(action) ? "proposed" : "pending";

export const SUPERSEDED_COPY = "A newer change for this food replaced it.";
const LIST_KINDS: ReadonlySet<string> = new Set(LIST_MARK_KINDS);
const markTarget = (action: CoachAction): string | null =>
  LIST_KINDS.has(action.kind) ? normalizeFoodName((action as { name: string }).name) : null;

/** A newer mark for the same food, on either list, ends an open proposal for it (review WARN 4). */
function supersede(entries: ChatAction[], incoming: readonly CoachAction[]): ChatAction[] {
  const targets = new Set(incoming.map(markTarget).filter((key) => key !== null));
  return targets.size === 0 ? entries : entries.map((entry) => entry.status === "proposed"
    && targets.has(markTarget(entry.action) ?? "") ? { ...entry, status: "dismissed", reason: SUPERSEDED_COPY } : entry);
}

function waitCopy(seconds: number): string {
  const wait = formatRetryDuration(seconds);
  return seconds >= 3600
    ? `You have used today's turns with ${ASSISTANT_NAME}. Try again in ${wait}.`
    : `That is enough turns with ${ASSISTANT_NAME} for now. Try again in ${wait}.`;
}

export function nextChatState(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "reset": return { ...initialChatState(null), composerDisabled: state.composerDisabled };
    case "send":
      return {
        ...state, typing: true, error: null, retryable: false,
        errorCode: carriedCode(state.pendingMessageId, state.errorCode, event.messageId),
        pendingText: event.text,
        pendingMessageId: event.messageId,
        messages: [...state.messages, {
          id: event.messageId, role: "user", content: event.text,
          seq: (state.messages.at(-1)?.seq ?? 0) + 1, pending: true,
        }],
      };
    case "attachment_retry":
      return { ...state, typing: true, error: null, retryable: false,
        errorCode: carriedCode(state.pendingMessageId, state.errorCode, state.pendingMessageId) };
    case "attachment_error": {
      const retryable = (event.status === 0 || event.status === 503) && event.code !== "nous_unconfirmed";
      return {
        ...state, typing: false,
        retryable,
        errorCode: failureCode(state.errorCode, event.code),
        error: event.status === 429 && event.retryAfterSeconds
          ? waitCopy(event.retryAfterSeconds)
          : formatUserError({
              status: event.status || null,
              code: event.code,
              message: event.message,
              retryAfterSeconds: event.retryAfterSeconds,
              subject: ASSISTANT_NAME,
            }),
        messages: retryable
          ? state.messages
          : state.messages.filter((message) => message.id !== event.messageId),
      };
    }
    case "turn": {
      const fromServer = event.response.messages.map((m) => ({ ...m, pending: false }));
      const ids = new Set(fromServer.map((m) => m.id));
      const messageId = fromServer.findLast((message) => message.role === "assistant")?.id ?? null;
      const incoming = new Set(event.response.actions.map((action) => action.actionId));
      const prior = new Map(state.actions.map((entry) => [entry.action.actionId, entry]));
      const fresh = event.response.actions.filter((action) => !prior.has(action.actionId));
      const { rules } = event.response;
      const actions = [
        ...supersede(state.actions.filter((entry) => !incoming.has(entry.action.actionId)), fresh),
        ...event.response.actions.map((action): ChatAction => prior.get(action.actionId)
          ?? { action, status: arrivalStatus(action), messageId,
            ...(event.response.fastPath ? { fastPath: true } : {}), ...(rules ? { rules } : {}) }),
      ];
      return {
        ...state, threadId: event.response.threadId, typing: false, pendingText: "",
        pendingMessageId: null,
        error: null, errorCode: null, retryable: false,
        messages: [...state.messages.filter((m) => !ids.has(m.id) && !m.pending), ...fromServer],
        suggestions: event.response.suggestions, draft: event.response.draft, actions,
        ...(rules && messageId ? { rulesByMessage: { ...state.rulesByMessage, [messageId]: rules } } : {}),
        composed: (event.response.composed == null ? []
          : Array.isArray(event.response.composed) ? event.response.composed : [event.response.composed])
          .map((meal, index): SourcedMeal => ({ ...meal, sourceMessageId: messageId, sourceIndex: index })),
      };
    }
    case "error": {
      const retryable = (event.status === 0 || event.status === 503) && event.code !== "nous_unconfirmed";
      return {
        ...state, typing: false,
        // A timeout or network loss may follow a saved reply. Retry with the same ID so the
        // server can replay it; a new first-turn ID could create a second chat.
        retryable,
        errorCode: failureCode(state.errorCode, event.code),
        pendingMessageId: retryable ? event.messageId ?? null : null,
        error: event.status === 429 && event.retryAfterSeconds
          ? waitCopy(event.retryAfterSeconds)
          : formatUserError({
              status: event.status || null,
              code: event.code,
              message: event.message,
              retryAfterSeconds: event.retryAfterSeconds,
              subject: ASSISTANT_NAME,
            }),
        // Drop the optimistic bubble the failed turn was for, so it doesn't linger forever as
        // a ghost "sending" message and a retry doesn't stack a second copy beside it.
        messages: state.messages.filter((m) => m.id !== event.messageId),
      };
    }
    case "connection": {
      const clearedOffline = event.online && state.error === COMPOSER_OFFLINE_COPY;
      return {
        ...state, composerDisabled: !event.online,
        error: event.online
          ? (clearedOffline ? null : state.error)
          : COMPOSER_OFFLINE_COPY,
        ...(clearedOffline ? { errorCode: null } : {}),
      };
    }
    case "restore":
      return { ...state, messages: event.messages, actions: event.actions?.map((entry): ChatAction => {
        if (entry.status === "pending") {
          return { ...entry, status: "failed", reason: "That action may not have finished. Try again." };
        }
        if (entry.status === "undoing") {
          return { ...entry, status: "failed", reason: "That undo may not have finished. Try again." };
        }
        return entry;
      }) ?? state.actions };
    case "action_applied":
      return { ...state, actions: state.actions.map((entry) => entry.action.actionId === event.actionId
        ? { ...entry, status: "applied", token: event.token, reason: undefined,
            nutritionUnchecked: event.nutritionUnchecked, notices: event.notices } : entry) };
    case "action_failed":
      return { ...state, actions: state.actions.map((entry) => {
        if (entry.action.actionId !== event.actionId) return entry;
        if (!event.askConfirm) return { ...entry, status: "failed", reason: event.reason };
        // A Confirm covers only what its card said: this one asks again, with the new reason.
        const { confirmed: _confirmed, ...rest } = entry;
        return { ...rest, status: "proposed", reason: event.reason };
      }) };
    case "action_undo_started":
      return { ...state, actions: state.actions.map((entry) =>
        entry.action.actionId === event.actionId && entry.status === "applied" && entry.token
          ? { ...entry, status: "undoing", reason: undefined } : entry) };
    case "action_undo_waiting":
      return { ...state, actions: state.actions.map((entry) =>
        entry.action.actionId === event.actionId && entry.status === "undoing"
          ? { ...entry, reason: UNDO_TIMEOUT_REASON } : entry) };
    case "action_retry": {
      const entry = state.actions.find((action) => action.action.actionId === event.actionId);
      if (!entry || entry.status !== "failed" || entry.token) return state;
      // A gated action that was never confirmed (a ledger cached before the gate) asks again.
      const status = entry.confirmed ? "pending" : arrivalStatus(entry.action);
      return { ...state, actions: state.actions.map((action) => action === entry
        ? { ...action, status, reason: undefined } : action) };
    }
    case "action_confirm":
    case "action_dismiss": {
      const entry = state.actions.find((action) => action.action.actionId === event.actionId);
      if (!entry || entry.status !== "proposed") return state;
      return { ...state, actions: state.actions.map((action) => action !== entry ? action
        : event.type === "action_confirm" ? { ...action, status: "pending", confirmed: true }
        : { ...action, status: "dismissed" }) };
    }
    case "compose_action":
      // The user tapped a button on a composed card or a food_ideas block. Every item on it was
      // grounded on the server; the shell's apply effect picks it up like any other pending action.
      if (state.actions.some((entry) => entry.action.actionId === event.action.actionId)) {
        return state;
      }
    {
      const card = event.cardIndex === undefined ? undefined : state.composed[event.cardIndex];
      const source = card?.sourceMessageId && typeof card.sourceIndex === "number"
        ? { messageId: card.sourceMessageId, cardIndex: card.sourceIndex } : undefined;
      const rules = event.messageId ? state.rulesByMessage?.[event.messageId] : undefined;
      return { ...state,
        composed: event.cardIndex === undefined ? state.composed
          : state.composed.filter((_, index) => index !== event.cardIndex),
        actions: [...supersede(state.actions, [event.action]),
        { action: event.action, status: arrivalStatus(event.action), messageId: event.messageId,
          ...(source ? { source } : {}), ...(rules ? { rules } : {}) }] };
    }
    case "action_undone":
      return { ...state, actions: state.actions.map((entry) => {
        if (entry.action.actionId !== event.actionId) return entry;
        const { token: _token, reason: _reason, ...rest } = entry;
        return { ...rest, status: "undone", already: event.already };
      }) };
    default:
      return state;
  }
}
