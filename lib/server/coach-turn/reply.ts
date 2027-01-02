/**
 * Model-turn answer assembly: reply text, shopping/card/profile/taste gates, live policy check,
 * next-best-action chip, what the coach learned, and fallback telemetry.
 */
import { claimsListMark, withoutListMarkMirrors } from "@/lib/coach/list-mark-confirmation";
import { actionSpecFor, claimsAction, type CoachAction } from "@/lib/coach/actions";
import { withoutRename } from "@/lib/coach/actions/change-shopping-list";
import { proposalTitle, waitingText } from "@/lib/coach/actions/confirm";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/shared";
import { mergeFoodEvidence } from "@/lib/coach/food-evidence";
import { projectLogText } from "@/lib/coach/log-confirmation";
import { heldLogDish } from "@/lib/coach/held-log-step";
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
import { allergyNames, newAllergies, ownWords, provesOthers } from "@/lib/server/coach-turn/allergy-names";
import { leavesOut, newLeavesOut } from "@/lib/server/coach-turn/leaves-out";
import { heldByCards, rulesHold } from "@/lib/server/coach-turn/rules-held";
import { keptMarks } from "@/lib/server/coach-turn/kept-marks";
import { OTHERS_NOT_DONE, REASK_INCOMPLETE, reaskMessage, reaskNextStep, REST_INCOMPLETE, waitingLogMessage } from "@/lib/coach/reask";
import { waitingLogs } from "@/lib/coach/waiting-log";
import { asksForPhoto, photoAnswer } from "@/lib/coach/photo-ask";
import { BELONGS_IN_RULES, honest, withoutTastes } from "@/lib/coach/learn";
import { foodRulesTold } from "@/lib/coach/rule-told";
import { accountFoodNames } from "@/lib/coach/memory";
import { appendLookupSources } from "@/lib/coach/lookup-sources";
import { nextBestAction } from "@/lib/coach/next-action";
import { abortMessage, listMarkCapNotice, OUT_OF_TIME_GROUNDING, sanitiseReply, TURN_STOP_REASONS } from "@/lib/coach/turn";
import { isOpenRouterModelId } from "@/lib/ai/models";
import { mayProposeTaste, tasteChipsCard } from "@/lib/server/coach-taste";
import type { TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { LEAVE_OUT_PROFILE_ID, NAMED_ALLERGY_PROFILE_ID } from "@/lib/policy/profiles/confirm-item";
import { FOOD_PREFERENCE_PROFILE_ID, foodNamedFacet } from "@/lib/policy/profiles/food-preference-rule";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { hasUnloggedMeal } from "@/lib/server/coach-unlogged-meal";
import { errMsg, logItemsOf, normNameKey } from "@/lib/server/coach-helpers";
import { INVALID_ARGS_PREFIX } from "@/lib/coach/dispatch";
import { claimsRuns, RUNS_NOT_CHANGED } from "@/lib/coach/actions/change-runs";
import { changesPlan } from "@/lib/coach/training-plan";
import { lookupTool } from "@/lib/coach/registry";
import { checkReply, type ReplyCheckResult } from "@/lib/coach/reply-check";
import { claimsPlanChange, PLAN_NOT_CHANGED, claimsLog, hasWorkout, onlyInTheChat } from "@/lib/server/coach-turn/plan-claim";
import { checkReplyLive } from "@/lib/server/reply-check";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { IntentRead } from "@/lib/server/coach-turn/intent";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import { withLoggedAmounts } from "@/lib/server/coach-turn/logged-amounts";
import { scanReply, type ModelEnv, type ModelState } from "@/lib/server/coach-turn/model-state";
import { validatedBlocks, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import { PRODUCTS_READY } from "@/lib/server/coach-turn/buy-claim";
import { takesPhotos } from "@/lib/server/coach-turn/photos-on";
import { postReady } from "@/lib/server/coach-turn/post-claim";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { clockIn } from "@/lib/server/day-context";
import { localDateIn } from "@/lib/server/jobs";
import { judgeUnderRules } from "@/lib/server/rules-stamp";
import type { CoachSuggestion } from "@/lib/coach/types";
import type { UiBlock } from "@/lib/coach/ui-blocks";

const EVENTS_HELD = "I made no card for your calendar, because I could not check the foods in it against your food rules.";
/** Under a card with names: a food that no list here knows is not on it, and neither is a diet. */
export const CHECK_THE_CARD = "Check that the card has all you told me. What is missing belongs in your food rules.";
/** The reply said "tap Confirm" twice, and there is no such card: the allergy is saved already or is somebody else's, or the change never came.
 *  It does not say that nothing changed: a note can be saved beside it, and an older card can still wait. */
export const nothingToConfirm = (message: string): string =>
  `There is no new card to confirm. ${/\b(?:all?erg|intoleran|c(?:o)?eliac)/i.test(message) ? "Your own allergies belong in your food rules, and you can change them there." : "Tell me once more what you want to change."}`;
/** Can what they wrote bring a card for a new food rule? */
const mayPropose = (text: string) => detectProfileCandidates(text).length > 0 || detectFoodPreference(text) !== null || allergyNames(text).length > 0 || leavesOut(text).length > 0;
/** Does it bring one? That card has a Confirm of its own, and is no action. */
export const proposes = async ({ profileInstances, profile }: Pick<TurnKit, "profileInstances" | "profile">, text: string): Promise<boolean> =>
  mayPropose(text) && validatedBlocks(await proposalBlock(profileInstances, profile?.avoid_allergens ?? [], text, () => "card").catch(() => null)).length > 0;
/** The model hears of the card for pork, eggs and so on only when it comes: told always, it promises one for "I won't eat pork" and saves nothing. */
export const leaveOutLines = async ({ profileInstances, profile }: Pick<TurnKit, "profileInstances" | "profile">, text: string): Promise<string[]> => {
  const card = leavesOut(text).length ? await proposalBlock(profileInstances, profile?.avoid_allergens ?? [], text, () => "card").catch(() => null) : null;
  return card?.kind === "dietary_profile_proposal" && card.profileId === LEAVE_OUT_PROFILE_ID ? [`CARD: the app puts a card under your reply: "${card.label}". Write no add_to_avoid for that food. Say that they can tap the card, and not that it is saved.`] : [];
};

async function proposalBlock(instances: readonly ProfileInstance[], allergens: readonly string[], message: string, newId: () => string): Promise<UiBlock | null> {
  const [{ proposeProfileFromMessage }, hydrate] = await Promise.all([
    import("@/lib/coach/profile-propose"), import("@/lib/coach/blocks/hydrate-dietary-profile"),
  ]);
  const text = ownWords(message), proposal = detectProfileCandidates(text).length > 0 ? proposeProfileFromMessage(text, instances) : null;
  const told = allergyNames(text), names = newAllergies(text, { profiles: instances.map((i) => i.profileId), foods: allergens });
  // One allergy that has a profile keeps that card. The profile holds one food, so two or more go on the card with names.
  const covered = proposal !== null && names.length > 0 && newAllergies(text, { profiles: [proposal.id], foods: allergens }).length === 0;
  if (names.length && !covered) return hydrate.hydrateNamedAllergies(newId(), names, names.filter((name) => !provesOthers(name)));
  if (told.length && !names.length && proposal?.id.startsWith("allergy_")) return null;
  // An empty place ("contains_ingredient:<name>") is no rule: saved, it would leave every food unchecked.
  const items = proposal?.items.filter((item) => !item.facet.includes("<")) ?? [];
  // "I'm vegan, I don't eat eggs" gets the card of the diet. A goal or a taste of the same message waits.
  const left = names.length ? [] : newLeavesOut(text, { profiles: instances.map((i) => i.profileId), foods: allergens });
  if (left.length && (!proposal || !items.length || /^(?:goal|preference_aversion)$/.test(proposal.category))) return hydrate.hydrateLeaveOut(newId(), left);
  if (proposal && items.length) return hydrate.hydrateDietaryProfileProposal(newId(), { ...proposal, items });
  const pref = detectFoodPreference(text);
  if (!pref) return null;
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
  const said = step.kind === "final" ? sanitiseReply(step.text) : null;
  let text = claimWithoutAction ? state.noSuchCard && step.kind === "final" && !claimsLog(step.text) ? nothingToConfirm(turn.question) : step.kind === "final" && !claimsLog(step.text) && claimsPlanChange(sanitiseReply(step.text), turn.question, turn.req.trainingPlan) ? PLAN_NOT_CHANGED : step.kind === "final" && claimsRuns(sanitiseReply(step.text)) ? RUNS_NOT_CHANGED : "I have not logged that yet. Tell me the amounts once more and I will."
    : step.kind === "final" ? withLoggedAmounts(said!, step.actions ?? [], actions) : abortMessage(step.kind === "abort" ? step.reason : "max_tool_calls");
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
      const dropped = shoppingItemNames(actions.filter((a) => a.kind === "add_to_shopping_list")).filter(blocked);
      const kept = actions.flatMap((a) => (a.kind === "change_shopping_list" ? a.lines.flatMap((l) => (l.rename && blocked(l.rename) ? [`${l.name} to ${l.rename}`] : [])) : []));
      actions = actions.flatMap((a): typeof actions => {
        if (a.kind === "change_shopping_list") { const lines = a.lines.flatMap((l) => (l.rename && blocked(l.rename) ? withoutRename(l) : [l])); return lines.length ? [{ ...a, lines }] : []; }
        if (a.kind !== "add_to_shopping_list") return [a];
        const names = a.names.filter((n) => !blocked(n));
        return names.length ? [{ ...a, names }] : [];
      });
      const unsure = (n: number) => `I could not confirm ${n === 1 ? "it fits" : "they fit"} your food rules.`;
      shoppingNotice = [...(dropped.length ? [`I did not add ${dropped.join(", ")} to your shopping list: ${unsure(dropped.length)}`] : []),
        ...(kept.length ? [`I did not rename ${kept.join(" or ")}: ${unsure(kept.length)}`] : [])].join(" ") || null;
    }
  }

  if (clarifying) {
    text = !actions.length ? actionClarifications.join(" ")
      : actions.some((a) => a.kind === "routine_change" || a.reviewWithRoutine)
        ? [...actionClarifications, proposedSummary(actions)].join(" ")
        : [`I have ${othersReady(actions)} ready.`, ...actionClarifications].join(" ");
    scanText = null;
  }
  if (groundingLate) { text = OUT_OF_TIME_GROUNDING; draft = null; composed = []; blocks = []; scanText = null; }
  if (!actions.length && hasWorkout(text, turn.question) && claimsPlanChange(text, turn.question, turn.req.trainingPlan)) text = `${text} ${onlyInTheChat(turn.req.trainingPlan)}`;
  if (shoppingNotice) text = `${text} ${shoppingNotice}`;
  if (!claimWithoutAction && logPolicyNotices.length) text = [text, ...logPolicyNotices].join(" ");
  const capNotice = !claimWithoutAction && !groundingLate && !actionClarifications.length ? listMarkCapNotice(step.kind === "final" ? step.actions : undefined) : null;
  if (capNotice) text = `${text} ${capNotice}`;
  const notices = scanText === null ? null : text.startsWith(scanText) ? text.slice(scanText.length).trim() : "";
  if (!claimWithoutAction && !groundingLate) text = appendLookupSources(text, lookupSources);

  // "I hate goblet squats, swap them" is about a workout: no food rule comes of it.
  const forPlan = step.kind === "final" && step.actions?.some(changesPlan);
  if (!blocks.length && !groundingLate && !forPlan && mayPropose(turn.question)) {
    try { const p = await proposalBlock(profileInstances, profile?.avoid_allergens ?? [], turn.question, newId); if (p) blocks = validatedBlocks(p); }
    catch (error) { console.error("dietary profile proposal failed", { error: errMsg(error) }); }
  }

  // The running scan writes the logged amounts into the text itself.
  const scan = scanText === null ? null : replyScan?.text === said ? replyScan.scan : scanReply(turn, kit, state, scanText, named).scan;
  const logItems = logItemsOf(actions, env.context);
  const projected = projectLogText(scanText ?? "", logItems, evidence, logPolicyNotices);
  if (scanText && text.startsWith(scanText)) text = projected.display + text.slice(scanText.length);
  const planReads = state.planReads.length ? planReadsForRequest(state.planReads, turn.question, turn.clock.date) : [];
  let planExempt = false;
  const adviceText = withoutPlanReports(projected.advice, planReads, () => { planExempt = true; });
  const checked = await checkReplyLive({ text, adviceText, logItems, logNotices: logPolicyNotices, planReads, named, draft, actions, evidence, profile }, scan);
  const { draftChecks, textChecks } = checked;
  let { suggestions, content } = checked;
  const { marks, said: marked, others, rest, undone: notDone, left, withLogs } = keptMarks(groundingLate ? [] : state.actions, checked, { question: turn.question, today: turn.clock.date, log: env.context?.day.entries });
  logFallback(state, claimWithoutAction, checked.replaced);
  draft = checked.draft; actions = checked.actions;
  if (checked.replaced && !groundingLate) {
    const retained = retainRequestedLogs(turn.question, state.actions, logItems, evidence);
    if (retained.length) {
      actions = retained; suggestions = [];
      const names = retained.flatMap((a) => a.kind === "log_meal" ? a.items.map((i) => i.name) : []);
      const notices = logPolicyNotices.filter((n) => names.some((name) => n === `Off-plan: ${name}.` || n.startsWith(`Not verified: ${name} (`)));
      content = ["Your food record is ready. I left the additional advice out because I could not verify it against your food rules.", ...notices, ...(left(retained) ? [OTHERS_NOT_DONE] : [])].join(" ");
    } else if (turn.req.confirmsLogs && !clarifying && !blocks.some((b) => b.kind === "dietary_profile_proposal")) {
      const { logs, others: undone } = waitingLogs(turn.question, rest, { allergens: profile?.avoid_allergens ?? [], foods: accountFoodNames(env.context?.lists).names,
        asked: { date: localDateIn(turn.clock.tz, new Date(turn.clock.now)), at: clockIn(turn.clock.now, turn.clock.tz) } });
      if (logs.length) {
        actions = logs; suggestions = [];
        content = [waitingLogMessage(withLogs(logs), logs.length, undone), ...actionClarifications, ...logPolicyNotices].join(" ");
      }
    }
  }
  const retainedRecord = checked.replaced !== undefined && actions.some((a) => a.kind === "log_meal");
  const report = !checked.replaced || retainedRecord || groundingLate ? null
    : shoppingReport(state.shopping, turn.question, checked.replaced.held ?? textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null })));
  if (report) { content = report; suggestions = []; }
  if (marks.length && !retainedRecord && !report) content = others.length ? reaskMessage(others).replace(REASK_INCOMPLETE, REST_INCOMPLETE) : "";
  if (content !== text) {
    const catalogReview = checked.replaced?.incomplete === false && catalogReviewIntent(turn.question) !== null;
    composed = [];
    blocks = blocks.filter((b) => b.kind === "post_draft" || b.kind === "products" || (!retainedRecord && (b.kind === "dietary_profile_proposal"
      || (catalogReview && b.kind === "food_search" && (b.intent === "eats" || b.intent === "avoid") && catalogReviewIntent(turn.question, b.query) === b.intent))));
    const held = !retainedRecord && !report && checked.replaced?.by === "reply_scan" && !blocks.length ? others : [];
    const next = held.length ? reaskNextStep(held, accountFoodNames(env.context?.lists)) : null;
    const chips = next ? hydrateQuickReplies(newId(), next.options) : null;
    if (next && chips) { content = reaskMessage(held, next.foods); blocks = [...blocks, chips]; }
  }
  // A dish that could not be checked leaves them with the app's own search, by the name they typed. It logs nothing.
  const dish = checked.replaced && !retainedRecord && !report && !groundingLate && !actions.some((a) => a.kind === "log_meal")
    && !blocks.some((b) => b.kind === "dietary_profile_proposal")
    ? heldLogDish(turn.question, checked.replaced, profile?.avoid_allergens ?? []) : null;
  if (dish) blocks = [...blocks, { kind: "log_search", v: 1, id: newId(), query: dish }];
  if (checked.replaced && !groundingLate && asksForPhoto(turn.question) && takesPhotos(turn)) content = `${content} ${photoAnswer(actions.some((a) => a.kind === "log_meal"))}`;
  // The card they asked for stays when the rest of the answer does not.
  const card = blocks.find((b) => b.kind === "post_draft" || b.kind === "products"), ready = !card ? "" : card.kind === "products" ? PRODUCTS_READY : postReady(card);
  if (!content.includes(ready)) content = `${ready} ${content}`;

  // What did not pass was the food talk. The change of a list is what they asked for, so it stays and is said first.
  if (marks.length) { actions = [...actions, ...marks]; content = [marked, capNotice, ...(retainedRecord ? [] : [notDone ? OTHERS_NOT_DONE : null, ...actionClarifications.filter((c) => !marked.includes(c))]), content].filter(Boolean).join(" ").trim(); }
  // A reminder has their own words, so it stays and is still said.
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
  // What goes in a note is told as well: "put a note on my dinner saying the shrimp gave me hives".
  const words = [turn.question, ...actions.flatMap((a) => (a.kind === "note_meal" && a.how !== "remove" && a.note ? [a.note] : []))].join("\n");
  const byWords = foodRulesTold(words), told = [...byWords, ...learned.rules.filter((one) => !byWords.includes(one))], asked = heldByCards(blocks), ruled = told.length === 0 ? ruleProposal : rulesHold(told, {
    profiles: [...profileInstances.map((i) => i.profileId), ...asked.profiles],
    foods: [...profile?.avoid_allergens ?? [], ...asked.foods, ...actions.flatMap((a) => a.kind === "add_to_avoid" ? [a.name] : [])],
  });
  content = waitingText(honest(content, learned, { message: words, acted: actions.length > 0, card: tasteCard, ruled }), actions);
  if (!ruled && asked.profiles.some((id) => id === NAMED_ALLERGY_PROFILE_ID || id === LEAVE_OUT_PROFILE_ID)) content = `${content.replace(BELONGS_IN_RULES, "").trim()}\n\n${CHECK_THE_CARD}`.trim();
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

function proposedSummary(actions: readonly CoachAction[]): string {
  const titles = actions.map((a) => {
    const spec = actionSpecFor(a.kind);
    return proposalTitle(a) ?? spec?.card.pending?.(a) ?? spec?.card.title(a) ?? "Updated your plan";
  });
  return `${titles.length === 1 ? "Proposed change" : "Proposed changes"}: ${titles.join("; ")}.`;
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
