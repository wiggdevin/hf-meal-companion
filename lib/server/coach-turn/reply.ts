/**
 * Model-turn answer assembly: reply text, shopping/card/profile/taste gates, live policy check,
 * next-best-action chip, what the coach learned, and fallback telemetry.
 */
import { claimsListMark, withoutListMarkMirrors } from "@/lib/coach/list-mark-confirmation";
import { claimsAction, type CoachAction } from "@/lib/coach/actions";
import { waitingText } from "@/lib/coach/actions/confirm";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/food-lists";
import { mergeFoodEvidence } from "@/lib/coach/food-evidence";
import { marked, projectLogText } from "@/lib/coach/log-confirmation";
import { type LogAction, ownFood, saysClaim, uncheckedNote, wantsLog, withPlainTitles } from "@/lib/coach/own-food";
import { ASK_SIZE, plainAnswer, RECORD_READY } from "@/lib/coach/plain-answer";
import { retainRequestedLogs } from "@/lib/coach/retain-logs";
import { catalogReviewIntent } from "@/lib/coach/catalog-review";
import { planReadsForRequest, withoutPlanReports } from "@/lib/coach/plan-report";
import { shoppingReport } from "@/lib/coach/shopping-report";
import { shoppingItemNames, withoutShoppingMirrors } from "@/lib/coach/shopping-confirmation";
import { hydrateNextActionChip } from "@/lib/coach/blocks/hydrate-next-action";
import { hydrateQuickReplies } from "@/lib/coach/blocks/quick-replies";
import { withoutLeftOutCard } from "@/lib/coach/card-left-out";
import { eventFoods, eventWords } from "@/lib/coach/blocks/calendar-events";
import { cardTexts } from "@/lib/coach/blocks/show-card";
import { detectFoodPreference } from "@/lib/coach/food-preference-detect";
import { detectProfileCandidates } from "@/lib/coach/profile-detect";
import { CALENDAR_READY } from "@/lib/server/coach-turn/calendar-claim";
import { claimsSkip } from "@/lib/server/coach-turn/skip-gate";
import { heldByCards, rulesHold } from "@/lib/server/coach-turn/rules-held";
import { reaskMessage, reaskNextStep } from "@/lib/coach/reask";
import { honest, withoutTastes } from "@/lib/coach/learn";
import { foodRulesTold } from "@/lib/coach/rule-told";
import { accountFoodNames } from "@/lib/coach/memory";
import { appendLookupSources } from "@/lib/coach/lookup-sources";
import { nextBestAction } from "@/lib/coach/next-action";
import { abortMessage, listMarkCapNotice, OUT_OF_TIME_GROUNDING, sanitiseReply, TURN_STOP_REASONS } from "@/lib/coach/turn";
import { isOpenRouterModelId } from "@/lib/ai/models";
import { mayProposeTaste, tasteChipsCard } from "@/lib/server/coach-taste";
import type { TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { FOOD_PREFERENCE_PROFILE_ID, foodNamedFacet } from "@/lib/policy/profiles/food-preference-rule";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { hasUnloggedMeal } from "@/lib/server/coach-unlogged-meal";
import { errMsg, logItemsOf, normNameKey } from "@/lib/server/coach-helpers";
import { INVALID_ARGS_PREFIX } from "@/lib/coach/dispatch";
import { changesPlan } from "@/lib/coach/training-plan";
import { lookupTool } from "@/lib/coach/registry";
import { checkReply, type ReplyCheckResult } from "@/lib/coach/reply-check";
import { claimsPlanChange, PLAN_NOT_CHANGED, claimsLog, hasWorkout, onlyInTheChat } from "@/lib/server/coach-turn/plan-claim";
import { checkReplyLive } from "@/lib/server/reply-check";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { IntentRead } from "@/lib/server/coach-turn/intent";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import { scanReply, type ModelEnv, type ModelState } from "@/lib/server/coach-turn/model-state";
import { validatedBlocks, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import { PRODUCTS_READY } from "@/lib/server/coach-turn/buy-claim";
import { postReady } from "@/lib/server/coach-turn/post-claim";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { judgeUnderRules } from "@/lib/server/rules-stamp";
import type { CoachSuggestion } from "@/lib/coach/types";
import type { UiBlock } from "@/lib/coach/ui-blocks";

const LEFT_OUT = "I left the additional advice out because I could not verify it against your food rules.";
const EVENTS_HELD = "I made no card for your calendar, because I could not check the foods in it against your food rules.";
/** What they wrote can bring a card for a new food rule. That one has a Confirm of its own, and is no action. */
export const mayPropose = (text: string) => detectProfileCandidates(text).length > 0 || detectFoodPreference(text) !== null;

async function proposalBlock(instances: readonly ProfileInstance[], text: string, newId: () => string): Promise<UiBlock | null> {
  const [{ proposeProfileFromMessage }, hydrate] = await Promise.all([
    import("@/lib/coach/profile-propose"), import("@/lib/coach/blocks/hydrate-dietary-profile"),
  ]);
  const proposal = detectProfileCandidates(text).length > 0 ? proposeProfileFromMessage(text, instances) : null;
  const catalogCard = proposal ? hydrate.hydrateDietaryProfileProposal(newId(), proposal) : null;
  // Unfilled template facets ("contains_ingredient:<name>") say less than the food the user named.
  if (catalogCard && !catalogCard.items.some((item) => item.facet.includes("<"))) return catalogCard;
  const pref = detectFoodPreference(text);
  if (!pref) return catalogCard;
  const facet = foodNamedFacet(pref.foodName);
  const stated = instances.find((i) => i.profileId === FOOD_PREFERENCE_PROFILE_ID)?.rules
    .some((r) => r.facet === facet && r.strength === pref.strength);
  return stated ? null : hydrate.hydrateFoodPreferenceProposal(newId(), pref);
}

export async function modelReply(
  turn: OpenTurn, kit: TurnKit, env: ModelEnv, state: ModelState, intent: IntentRead,
): Promise<TurnOutcome> {
  const { newId } = turn, { profile, profileInstances } = kit;
  const { step, claimWithoutAction, claimCorrectionRequested, groundingLate, actionClarifications,
    recipeRefusals, logPolicyNotices, lookupSources, replyScan, replyClaimDropped } = state;
  const evidence = mergeFoodEvidence(state.evidence, kit.foodEvidence);
  let { draft, composed, blocks, actions } = state;
  let text = claimWithoutAction ? step.kind === "final" && !claimsLog(step.text) && claimsPlanChange(sanitiseReply(step.text), turn.question, turn.req.trainingPlan) ? PLAN_NOT_CHANGED : "I have not logged that yet. Tell me the amounts once more and I will."
    : step.kind === "final" ? sanitiseReply(step.text) : abortMessage(step.kind === "abort" ? step.reason : "max_tool_calls");
  let scanText: string | null = !claimWithoutAction && step.kind === "final" ? text : null;
  const clarifying = !claimWithoutAction && actionClarifications.length > 0
    && (recipeRefusals.length > 0 || claimCorrectionRequested || replyClaimDropped || claimsAction(text) || !/\?\s*$/.test(text));
  let named = step.kind === "final" && !groundingLate
    ? withoutListMarkMirrors(withoutShoppingMirrors(step.suggestions ?? [], step.actions ?? []), [...(step.actions ?? []), ...actions]) : [];

  // With no prose left to scan, still scan shopping items and suggestion cards on their own.
  let shoppingNotice: string | null = null;
  if (scanText === null || clarifying || groundingLate) {
    const items = shoppingItemNames(actions);
    const verdict = !items.length && !named.length ? null : await scanReply(turn, kit, state, "", named).scan;
    if (verdict?.hardRulesActive && (!verdict.complete || verdict.failing.length > 0)) {
      const failed = new Set(verdict.failing.map((f) => normNameKey(f.name)));
      const blocked = (name: string) => !verdict.complete || failed.has(normNameKey(name));
      named = named.filter((card) => !blocked(card.name));
      actions = actions.flatMap((a): typeof actions => {
        if (a.kind !== "add_to_shopping_list") return [a];
        const names = a.names.filter((n) => !blocked(n));
        return names.length ? [{ ...a, names }] : [];
      });
      const dropped = items.filter(blocked);
      if (dropped.length) {
        shoppingNotice = `I did not add ${dropped.join(", ")} to your shopping list: I could not confirm ${dropped.length === 1 ? "it fits" : "they fit"} your food rules.`;
      }
    }
  }

  if (clarifying) {
    text = !actions.length ? actionClarifications.join(" ")
      : [`I have ${othersReady(actions)} ready.`, ...actionClarifications].join(" ");
    scanText = null;
  }
  if (groundingLate) { text = OUT_OF_TIME_GROUNDING; draft = null; composed = []; blocks = []; scanText = null; }
  if (!actions.length && hasWorkout(text, turn.question) && claimsPlanChange(text, turn.question, turn.req.trainingPlan)) text = `${text} ${onlyInTheChat(turn.req.trainingPlan)}`;
  if (shoppingNotice) text = `${text} ${shoppingNotice}`;
  if (!claimWithoutAction && logPolicyNotices.length) text = [text, ...logPolicyNotices].join(" ");
  if (!claimWithoutAction && !groundingLate && !actionClarifications.length) {
    const capNotice = listMarkCapNotice(step.kind === "final" ? step.actions : undefined);
    if (capNotice) text = `${text} ${capNotice}`;
  }
  const notices = scanText === null ? null : text.startsWith(scanText) ? text.slice(scanText.length).trim() : "";
  if (!claimWithoutAction && !groundingLate) text = appendLookupSources(text, lookupSources);

  // "I hate goblet squats, swap them" is about a workout: no food rule comes of it.
  const forPlan = step.kind === "final" && step.actions?.some(changesPlan);
  if (!blocks.length && !groundingLate && !forPlan && mayPropose(turn.question)) {
    try { const p = await proposalBlock(profileInstances, turn.question, newId); if (p) blocks = validatedBlocks(p); }
    catch (error) { console.error("dietary profile proposal failed", { error: errMsg(error) }); }
  }

  const scan = scanText === null ? null : replyScan?.text === scanText ? replyScan.scan : scanReply(turn, kit, state, scanText, named).scan;
  const logItems = logItemsOf(actions, env.context);
  const projected = projectLogText(scanText ?? "", logItems, evidence, logPolicyNotices, `${state.reminderSaid ?? ""} ${state.reminderRefused ?? ""}`);
  if (scanText && text.startsWith(scanText)) text = projected.display + text.slice(scanText.length);
  const planReads = state.planReads.length ? planReadsForRequest(state.planReads, turn.question, turn.clock.date) : [];
  let planExempt = false;
  const adviceText = withoutPlanReports(projected.advice, planReads, () => { planExempt = true; });
  // What they ate or asked to log is no advice: when nothing is known against it, the answer about its size and its log stays, and says that it was not checked.
  const toCheck = { text, adviceText, logItems, logNotices: logPolicyNotices, planReads, named, draft, actions, evidence, profile };
  const theirs = [turn.question, ...(env.earlier ?? []).slice(-3)], logs = withPlainTitles(actions, theirs).filter((a): a is LogAction => a.kind === "log_meal");
  const asked = retainRequestedLogs(turn.question, withPlainTitles(state.actions, theirs), logItems, evidence, env.earlier);
  const plainly = (names: readonly string[], of: readonly LogAction[]) => plainAnswer(projected.display, theirs, names, of, projected.sure);
  let checked = await checkReplyLive({ ...toCheck, own: ownFood(turn.question, env.earlier, asked, logs) }, scan);
  const plain = checked.unverified ? plainly(checked.unverified, logs) || (logs.length ? RECORD_READY : wantsLog(turn.question) ? ASK_SIZE : "") : "";
  if (checked.unverified && !plain) checked = await checkReplyLive(toCheck, scan);
  const { draftChecks, textChecks } = checked;
  let { suggestions, content } = checked;
  logFallback(state, claimWithoutAction, checked.replaced);
  draft = checked.draft; actions = checked.unverified ? withPlainTitles(checked.actions, theirs) : checked.actions;
  if (checked.unverified) {
    // The line about a reminder is ours, so it stays. The coach's own "I could not check it" is said again below.
    const ours = state.reminderSaid ?? "", cut = (ours ? projected.display.replace(ours, "") : projected.display).split(/(?<=[.!?])\s+/)
      .some((s) => s.trim() && !plain.split(/(?<=[.!?])\s+/).includes(s) && !/^i (?:couldn['\u2019]t|could not) check [^,;:]* against your food rules[.!]?$/i.test(s.trim()));
    content = text = [plain, text.slice(projected.display.length).trim(), cut || projected.held ? LEFT_OUT : "", ours, uncheckedNote(checked.unverified, adviceText, logs, logPolicyNotices)].filter(Boolean).join(" ");
  } else if (projected.held && !checked.replaced) content = text = `${content} ${LEFT_OUT}`;
  if (checked.replaced && !groundingLate) {
    if (asked.length) {
      actions = asked; suggestions = [];
      const names = asked.flatMap((a) => a.items.map((i) => i.name));
      content = [plainly([], asked) || RECORD_READY, LEFT_OUT, ...marked(names, logPolicyNotices)].join(" ");
    }
  }
  // A log of a food with a mark is saved with no title or note that calls it fine.
  if (logPolicyNotices.length) actions = withPlainTitles(actions, theirs).map((a) => a.kind === "log_meal" && a.note && !turn.question.includes(a.note) && a.note.toLowerCase().split(/[^\p{L}-]+/u).some(saysClaim) ? { ...a, note: undefined } : a);
  const retainedRecord = checked.replaced !== undefined && actions.some((a) => a.kind === "log_meal");
  const report = !checked.replaced || retainedRecord || groundingLate ? null
    : shoppingReport(state.shopping, turn.question, checked.replaced.held ?? textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null })));
  if (report) { content = report; suggestions = []; }
  if (content !== text) {
    const catalogReview = checked.replaced?.incomplete === false && catalogReviewIntent(turn.question) !== null;
    composed = [];
    blocks = blocks.filter((b) => b.kind === "post_draft" || b.kind === "products" || (!retainedRecord && (b.kind === "dietary_profile_proposal"
      || (catalogReview && b.kind === "food_search" && (b.intent === "eats" || b.intent === "avoid") && catalogReviewIntent(turn.question, b.query) === b.intent))));
    const held = !retainedRecord && !report && checked.replaced?.by === "reply_scan" && !blocks.length ? checked.replaced.held ?? [] : [];
    const next = held.length ? reaskNextStep(held, accountFoodNames(env.context?.lists)) : null;
    const chips = next ? hydrateQuickReplies(newId(), next.options) : null;
    if (next && chips) { content = reaskMessage(held, next.foods); blocks = [...blocks, chips]; }
  }
  // The card they asked for stays when the rest of the answer does not.
  const card = blocks.find((b) => b.kind === "post_draft" || b.kind === "products"), ready = !card ? "" : card.kind === "products" ? PRODUCTS_READY : postReady(card);
  if (!content.includes(ready)) content = `${ready} ${content}`;

  // What did not pass was the food talk. A reminder has their own words, so it stays and is still said.
  if (checked.replaced && !groundingLate && state.reminderSaid) {
    actions = [...actions, ...state.actions.filter((a) => a.kind === "set_reminder" || a.kind === "delete_reminder")];
    content = `${content} ${state.reminderSaid}`;
  }
  // Fail closed on the events that the model wrote on a card: the food rules read every word.
  const eventCard = blocks.find((b) => b.kind === "calendar_events");
  if (eventCard?.kind === "calendar_events") {
    const words = eventWords(eventCard), onCard = eventFoods(eventCard);
    let passed = false;
    try {
      const check = await checkReplyLive({ text: words, adviceText: words, named: onCard, draft: null, actions: [], evidence, profile },
        scanReply(turn, kit, state, words, onCard).scan);
      passed = !check.replaced && check.content === words;
    } catch { /* Not checked, so not shown. */ }
    if (!passed) {
      blocks = blocks.filter((b) => b !== eventCard);
      content = content.includes(CALENDAR_READY) ? content.replace(CALENDAR_READY, EVENTS_HELD) : EVENTS_HELD;
    }
  }
  // Fail closed on generative `show_card` text: drop if actions ran, writes claimed, or rule check fails.
  const shownCard = state.toolCalls.some((c) => c.name === "show_card") ? blocks.find((b) => b.kind === "ui") : undefined;
  if (shownCard?.kind === "ui") {
    const card = cardTexts(shownCard), texts = [...card.said, ...card.planned], words = texts.join("\n");
    const untrue = claimsAction(words) || claimsSkip(words) || claimsListMark(words);
    let keep = !actions.length && !untrue;
    if (keep) {
      try {
        const asReply = (said: string) => ({ text: said, adviceText: said, named: [], draft: null, actions: [], evidence, profile });
        const passes = (said: string, check: ReplyCheckResult) => !check.replaced && check.content === said;
        keep = texts.every((each) => passes(each, checkReply(asReply(each))))
          && passes(words, await checkReplyLive(asReply(words), scanReply(turn, kit, state, words, [], [], undefined, undefined,
            { ...card, avoided: env.context?.lists.allAvoided ?? null }).scan));
      } catch { keep = false; }
    }
    if (!keep) blocks = blocks.filter((b) => b !== shownCard);
    if (!keep) content = text = withoutLeftOutCard(text, notices, actions.length ? "action" : untrue ? "untrue" : "unchecked");
  }

  let tasteChips: TasteChipsProposal | null = null;
  const delivered = step.kind === "final" && content === text && !claimWithoutAction && !groundingLate;
  const ruleProposal = blocks.some((b) => b.kind === "dietary_profile_proposal" && b.profileId !== FOOD_PREFERENCE_PROFILE_ID);
  if (delivered && !ruleProposal && mayProposeTaste(turn.question)) {
    const card = await beforeDeadline(
      () => tasteChipsCard(turn.question, turn.userId, newId, kit.turnAbort.signal).catch((error: unknown) => {
        console.error("taste chips proposal failed", { error: error instanceof Error ? error.name : "unknown" }); // Name only: avoid echoing user text.
        return null;
      }), turn.replyDeadlineAt);
    tasteChips = card === LATE ? null : card;
    if (tasteChips?.dislikes.length) {
      blocks = blocks.filter((b) => !(b.kind === "dietary_profile_proposal"
        && b.profileId === FOOD_PREFERENCE_PROFILE_ID && b.items.every((i) => i.strength === "avoid")));
    }
  }
  if (delivered) {
    const readAbort = new AbortController(), onTurnAbort = () => readAbort.abort();
    if (kit.turnAbort.signal.aborted) onTurnAbort(); else kit.turnAbort.signal.addEventListener("abort", onTurnAbort, { once: true });
    let unlogged: boolean | typeof LATE;
    try {
      unlogged = await beforeDeadline(() => hasUnloggedMeal(turn.client, turn.userId, turn.clock, kit.logEntryExists, readAbort.signal), turn.replyDeadlineAt);
      if (unlogged === LATE) readAbort.abort();
    } finally { kit.turnAbort.signal.removeEventListener("abort", onTurnAbort); }
    const candidate = await nextBestAction({
      hasUnloggedMealToday: unlogged !== LATE && unlogged,
      hasPendingProfileConfirmation: blocks.some((b) => b.kind === "dietary_profile_proposal"),
      hasUncheckedLabelFood: draftChecks.some((c) => c.verdict === "unverified") || suggestions.some((c) => c.verdict === "unverified"),
      hasSuggestionsAvailable: !clarifying && !recipeRefusals.length && (pickableSuggestions(suggestions, actions).length > 0
        || (blocks.some((b) => b.kind === "food_ideas") && !actions.some((a) => a.kind === "log_meal"))),
    });
    if (candidate) blocks = [...blocks, hydrateNextActionChip(newId(), candidate)];
  }

  const scanResult = planExempt && scan ? await scan : null;
  if (planExempt && !checked.replaced && scanResult && (scanResult.hardRulesActive || !scanResult.complete)) {
    content += " That is what your saved plan says. Its foods were not re-checked against your current food rules.";
  }
  if (!checked.replaced && composed.length && state.suggestMessage && !content.includes(state.suggestMessage)) content = `${content} ${state.suggestMessage}`;
  const tasteCard = tasteChips !== null || blocks.some((b) => b.kind === "dietary_profile_proposal");
  const learned = tasteCard || actions.some((a) => (LIST_MARK_KINDS as readonly string[]).includes(a.kind)) ? withoutTastes(state.learned) : state.learned;
  const was = learned.ops.flatMap((o) => learned.was[o.id] ? [[o.id, learned.was[o.id]] as const] : []);
  const byWords = foodRulesTold(turn.question), told = [...byWords, ...learned.rules.filter((one) => !byWords.includes(one))], onCards = heldByCards(blocks), ruled = told.length === 0 ? ruleProposal : rulesHold(told, {
    profiles: [...profileInstances.map((i) => i.profileId), ...onCards.profiles],
    foods: [...profile?.avoid_allergens ?? [], ...onCards.foods, ...actions.flatMap((a) => a.kind === "add_to_avoid" ? [a.name] : [])],
  });
  content = waitingText(honest(content, learned, { message: turn.question, acted: actions.length > 0, card: tasteCard, ruled }), actions);
  const rules = state.rules !== undefined || !composed.length ? state.rules
    : (await judgeUnderRules({ client: turn.client, userId: turn.userId, reading: kit.rulesReading,
      now: turn.now, deadlineAt: turn.replyDeadlineAt, judge: async () => undefined, cards: composed })).rules;
  const { modelId, fallbackReason, toolCalls, toolsUsed } = state;
  return {
    kind: "model", content, modelId, memory: learned.ops,
    toolCalls: { calls: toolCalls.map(({ failure: _f, ...stored }) => stored), actions, suggestions, composed,
      blocks: validatedBlocks(...blocks), ...(recipeRefusals.length ? { recipeRefusals } : {}), ...(tasteChips ? { tasteChips } : {}),
      ...(learned.ops.length ? { memoryTried: true, ...(was.length ? { memoryWas: Object.fromEntries(was) } : {}) } : {}), ...(learned.asks.length ? { memoryAsk: learned.asks } : {}) },
    policyChecks: [...suggestions, ...draftChecks, ...textChecks, ...(claimWithoutAction ? [{ verdict: "blocked", reason: "claim_without_action" }] : [])],
    body: {
      suggestions, actions, draft, composed, deflected: false, toolsUsed, ...(rules === undefined ? {} : { rules }),
      model: { provider: isOpenRouterModelId(modelId) ? "openrouter" : "gemini", modelId, ...(fallbackReason ? { fellBackBecause: fallbackReason } : {}) },
      get timings() { return { intent: intent.intentMs, model: state.modelMs, ground: state.groundMs }; },
    },
  };
}

function othersReady(actions: readonly CoachAction[]): string {
  const week = actions.length === 1 && actions[0].kind === "plan_meals" ? actions[0].meals.length : 0, count = week || actions.length, one = week ? "meal" : "item";
  return count === 1 ? `the other ${one}` : `${count} other ${one}s`;
}
function pickableSuggestions(suggestions: CoachSuggestion[], actions: CoachAction[]): CoachSuggestion[] {
  const logged = actions.flatMap((a) => a.kind === "log_meal" ? a.items : []);
  const loggedNames = new Set(logged.map((i) => normNameKey(i.name)));
  const loggedRefs = new Set(logged.flatMap((i) => "foodRefId" in i && typeof i.foodRefId === "string" ? [i.foodRefId] : []));
  return suggestions.filter((c) => c.verdict !== "blocked" && !loggedNames.has(normNameKey(c.name)) && !(c.foodRefId && loggedRefs.has(c.foodRefId)));
}

/** Codes and counts only — never user words, replies, food names, or raw error text. */
function logFallback(state: ModelState, claimWithoutAction: boolean, replaced: ReplyCheckResult["replaced"]): void {
  const { step } = state;
  const cause = claimWithoutAction ? "claim_without_action"
    : step.kind === "abort" ? (TURN_STOP_REASONS.has(step.reason) ? step.reason : "model_abort")
    : step.kind === "tool" ? "max_tool_calls" : replaced?.by ?? null;
  if (cause === null) return;
  const failed = state.toolCalls.filter((c) => !c.ok);
  console.warn("coach turn fallback", {
    cause, modelId: state.modelId, toolCalls: state.toolCalls.length, failedToolCalls: failed.length,
    invalidToolArgs: failed.filter((c) => (c.error ?? "").startsWith(INVALID_ARGS_PREFIX)).length,
    tools: [...new Set(state.toolsUsed)], abortCorrected: state.abortCorrectionRequested,
    failedTools: failed.slice(0, 8).map((c) => ({ tool: lookupTool(c.name) ? c.name : "(unknown)", ...c.failure })),
    ...(cause === "model_abort" && step.kind === "abort" ? { modelReasonChars: step.reason.length } : {}),
    ...(replaced ? { replacedBy: replaced.by, held: replaced.reasons.slice(0, 8), incomplete: replaced.incomplete } : {}),
  });
}
