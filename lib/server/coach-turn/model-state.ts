/** Mutable working state for the model loop and reply assembly stages. */
import type { CoachFact } from "@/lib/coach/account-memory";
import { NOTHING_LEARNED, type Learned } from "@/lib/coach/learn";
import type { CoachAction } from "@/lib/coach/actions";
import type { CalendarState } from "@/lib/coach/calendar";
import type { ArgIssue } from "@/lib/coach/dispatch";
import type { BlockHydrationContext } from "@/lib/coach/blocks";
import type { HistoryMessage } from "@/lib/coach/history";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { LookupSource } from "@/lib/coach/lookup-types";
import type { EvidenceByName } from "@/lib/coach/policy";
import type { ClassifiedAsk } from "@/lib/coach/refusal-guard";
import type { RawSuggestion, TurnStep } from "@/lib/coach/turn";
import type { CoachDraft } from "@/lib/coach/types";
import type { UiBlock } from "@/lib/coach/ui-blocks";
import type { Reminder } from "@/lib/reminders/types";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { COACH_MODEL_ID } from "@/lib/ai/models";
import type { buildCoachContext } from "@/lib/server/coach-context";
import { REPLY_CHECK_BUDGET_MS, startReplyScan, type ReplyScan, type ReplyScanInput } from "@/lib/server/reply-check";
import type { LoggedIdentities } from "@/lib/coach/reply-check";
import { mergeFoodEvidence } from "@/lib/coach/food-evidence";
import { planReadsForRequest, type PlanRead } from "@/lib/coach/plan-report";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

export type ModelEnv = {
  context: Awaited<ReturnType<typeof buildCoachContext>> | null;
  blockContext: BlockHydrationContext; intent: ClassifiedAsk; lastCoachMessage?: string | null; calendarCard?: string | null; postCard?: boolean; shopCard?: boolean;
  /** The facts m1, m2, … that the model saw. Null: the coach learns nothing in this turn. */
  memory?: readonly CoachFact[] | null;
  calendar: { state: CalendarState; before: readonly HistoryMessage[] };
  /** What they wrote in this chat before, oldest first. */ earlier?: readonly string[];
  /** Their reminders by id, when the talk is about reminders. */ reminders?: ReadonlyMap<string, Reminder>;
};
export type ToolFailure = { kind: "invalid_args"; args: ArgIssue[] } | { kind: "refused" } | { kind: "unknown_tool" }
  | { kind: "threw"; errorName: string; status?: number };

export type ModelState = {
  transcript: string[]; modelId: string; fallbackReason: "capacity" | "failed" | null;
  toolCalls: { name: string; ok: boolean; error?: string; result?: unknown; failure?: ToolFailure }[];
  toolsUsed: string[]; toolRuns: Record<string, { ran: number; invalid: number }>;
  draft: CoachDraft | null; composed: ComposedMeal[]; blocks: UiBlock[];
  seenEntries: Map<string, string>; planReads: PlanRead[]; shopping: unknown; busyDays: string[]; step: TurnStep; actions: CoachAction[];
  rules: RulesStamp | null | undefined; actionClarifications: string[]; recipeRefusals: string[]; logPolicyNotices: string[];
  claimCorrectionRequested: boolean; refusalCorrectionRequested: boolean; abortCorrectionRequested: boolean; calendarCorrectionRequested: boolean; postCorrectionRequested: boolean; buyCorrectionRequested: boolean; freeCorrectionRequested: boolean;
  claimWithoutAction: boolean; /** The reply says "tap Confirm", and no card has that button. */ noSuchCard: boolean; replyClaimDropped: boolean; groundingLate: boolean;
  reminderCorrected: boolean; /** What the reply says about the reminders that are set, or why none is. */ reminderSaid: string | null; reminderRefused: string | null;
  lookupSources: LookupSource[]; suggestMessage: string | null; used: number; modelMs: number; groundMs: number;
  /** The names on their Avoid list, as many as could be read. */ avoided: readonly string[] | null;
  learned: Learned; evidence: EvidenceByName; replyScan: { text: string; scan: Promise<ReplyScan> } | null;
};

export const newModelState = (transcript: string[], preGroundMs: number, avoided: ModelState["avoided"] = null): ModelState => ({
  transcript, modelId: COACH_MODEL_ID, fallbackReason: null, toolCalls: [], toolsUsed: [], toolRuns: {},
  draft: null, composed: [], blocks: [], seenEntries: new Map(), planReads: [], shopping: null, busyDays: [],
  step: { kind: "abort", reason: "empty_tool_step" }, actions: [], rules: undefined,
  actionClarifications: [], recipeRefusals: [], logPolicyNotices: [],
  claimCorrectionRequested: false, refusalCorrectionRequested: false, abortCorrectionRequested: false, calendarCorrectionRequested: false, postCorrectionRequested: false, buyCorrectionRequested: false, freeCorrectionRequested: false,
  claimWithoutAction: false, noSuchCard: false, replyClaimDropped: false, groundingLate: false, reminderCorrected: false, reminderSaid: null, reminderRefused: null,
  lookupSources: [], suggestMessage: null, used: 0, modelMs: 0, groundMs: preGroundMs, avoided, learned: NOTHING_LEARNED, evidence: {}, replyScan: null,
});

/** Starts the reply scan alongside grounding/verify on its own deadline. */
export function scanReply(
  turn: OpenTurn, kit: TurnKit, state: ModelState, text: string, named: RawSuggestion[],
  loggedNames: readonly string[] = [], groundedLogged?: Promise<LoggedIdentities>,
  pendingActions?: readonly { kind: string; names?: unknown }[], card?: ReplyScanInput["card"],
): { text: string; scan: Promise<ReplyScan> } {
  const evidence = mergeFoodEvidence(state.evidence, kit.foodEvidence);
  const completedGrounding = groundedLogged?.then((logged) => { Object.assign(evidence, mergeFoodEvidence(evidence, kit.foodEvidence)); return logged; });
  return {
    text, scan: startReplyScan({
      userId: turn.userId, text, named, evidence, profile: kit.profile, logNotices: state.logPolicyNotices,
      planReads: state.planReads.length ? planReadsForRequest(state.planReads, turn.question, turn.clock.date) : [],
      blockFoods: state.draft?.items.map(({ name, foodRefId }) => ({ name, foodRefId })) ?? [],
      actions: state.actions, loggedNames, groundedLogged: completedGrounding, pendingActions, card, avoided: state.avoided,
    }, kit.replyPorts, Math.min(turn.replyDeadlineAt, Date.now() + REPLY_CHECK_BUDGET_MS)),
  };
}
