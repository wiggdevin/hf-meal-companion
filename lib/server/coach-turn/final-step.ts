import {coordinateRoutine,reviewRoutinePlan,routineProseNotices} from "./routine-actions";
/** Final-step settlement: parallel reply scan, grounding, policy/skip/scope gates, and one-shot correction checks. */
import { actionsInScope, scopeDropNotice } from "@/lib/coach/scope";
import { claimsListMark, hasMismatchedListConfirmation, withoutListMarkConfirmations, withoutListMarkMirrors }
  from "@/lib/coach/list-mark-confirmation";
import { LIST_MARK_KINDS } from "@/lib/coach/actions/shared";
import { GUT_CARD_ABSENT, GUT_CARD_TAP } from "@/lib/coach/actions/log-gut";
import { withoutShoppingMirrors } from "@/lib/coach/shopping-confirmation";
import { actionSpecFor, claimsAction, groundAndExpandActions } from "@/lib/coach/actions";
import { promisesCard } from "@/lib/coach/actions/confirm";
import { listLast } from "@/lib/coach/actions/build-shopping-list";
import { joinChanges } from "@/lib/coach/actions/change-exercises";
import { afterRuns, runsFirst } from "@/lib/coach/actions/change-runs";
import { chainWorkouts } from "@/lib/coach/actions/log-workout";
import { marksFirst } from "@/lib/coach/actions/mark-eaten";
import { countFirst } from "@/lib/coach/actions/set-meal-count";
import { joinMeals, markSeries } from "@/lib/coach/actions/plan-meals";
import { joinMoves } from "@/lib/coach/actions/move-workout";
import { changesPlan } from "@/lib/coach/training-plan";
import { runDirectBlockTool } from "@/lib/coach/blocks";
import { hydrateComparison } from "@/lib/coach/blocks/hydrate-comparison";
import { INVALID_ARGS_PREFIX } from "@/lib/coach/dispatch";
import { learnFrom, NOTHING_LEARNED, withoutMemoryClaims } from "@/lib/coach/learn";
import { isGenericRefusal, needsRefusalCorrection, REFUSAL_CORRECTION } from "@/lib/coach/refusal-guard";
import { loggedFoodIdentities, type LoggedIdentities } from "@/lib/coach/reply-check";
import { plannedMealTitles } from "@/lib/coach/plan-report";
import { OUT_OF_TIME_GROUNDING, sanitiseReply, TURN_LIMITS, type TurnStep } from "@/lib/coach/turn";
import { claimsChart, heuristic, verifyReply } from "@/lib/coach/verify";
import { unsaidClaim } from "@/lib/coach/waiting-log";
import { logItemsOf } from "@/lib/server/coach-helpers";
import { applyGroundedActionPolicies } from "@/lib/server/coach-role-advice";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { asksTime, claimsFree, doubtsFree, LOOK_FIRST, READ_FIRST, withoutFree, type FreeTalk } from "@/lib/server/coach-turn/free-claim";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import { withLoggedAmounts } from "@/lib/server/coach-turn/logged-amounts";
import { scanReply, type ModelEnv, type ModelState } from "@/lib/server/coach-turn/model-state";
import { validatedBlocks } from "@/lib/server/coach-turn/outcome";
import { besideReminders } from "@/lib/server/coach-turn/reminder-beside";
import { remindsHere, settleReminders } from "@/lib/server/coach-turn/reminder-gate";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { judgeUnderRules, needsStamp } from "@/lib/server/rules-stamp";
import { remindersOn } from "@/lib/server/vapid";
import { besideCalendar, CALENDAR_READY, calendarCorrection, calendarLine, doubtsCalendar, leftOut } from "@/lib/server/coach-turn/calendar-claim";
import { claimsPlanChange, hasWorkout, mayMeanThePlan } from "@/lib/server/coach-turn/plan-claim";
import { besidePost, CARD_CORRECTION, claimsPosted, NOT_POSTED, ON_THE_CARD, POST_CORRECTION, postReady } from "@/lib/server/coach-turn/post-claim";
import { besideProducts, BUY_CORRECTION, claimsBought, doubtsBuy, namesPrice, NO_PRICE, NOT_BOUGHT, ON_SHOP_CARD, withoutBuying } from "@/lib/server/coach-turn/buy-claim";
import { proposes } from "@/lib/server/coach-turn/reply";
import { withoutEarlyList } from "@/lib/server/coach-turn/early-list";
import { claimsSkip, gateSkips, SKIP_NOT_CONFIRMED } from "@/lib/server/coach-turn/skip-gate";

/** Not "the action in `actions`" alone: that asks for a mark on their own Avoid list where somebody else has the allergy. */
const NO_CARD_CORRECTION = "SYSTEM: Your reply says to tap Confirm, but no card with that button comes with it. If they asked for a change of their own, reply again with the action in `actions`. If not, reply again without a word about a card. The allergy of somebody else is no rule of theirs.";
export const RECIPE_WIDGET_NO_WRITE = "Nothing was logged or changed from here. Tap Log it on a recipe to log it.";
/** What stopped one of these is always said: the words of a reply can claim them in more ways than a list of verbs holds. */
const SAID = new Set(["log_workout", "correct_amount", "remove_logged_food", "mark_eaten", "mark_not_eaten", "set_meal_times", "plan_meals", "set_meal_count", "note_meal", "change_shopping_list", "build_shopping_list", "change_kitchen", "set_day_type", "routine_change"]), mustSay = (a: { kind: string }) => changesPlan(a) || SAID.has(a.kind);
/** A week can lose some of its meals, and that is said too. */
const wishes = (actions: readonly { kind: string; meals?: unknown; left?: unknown }[]) => actions.filter(mustSay)
  .reduce((n, { meals, left }) => n + (Array.isArray(meals) ? meals.length + (Array.isArray(left) ? left.length : 0) : 1), 0);
const askedFor = <A extends { kind: string }>(actions: readonly A[], today: string, plan: OpenTurn["req"]["trainingPlan"]) => listLast(marksFirst(countFirst(chainWorkouts(runsFirst(joinChanges(joinMoves(joinMeals(actions, today), plan && afterRuns(plan, actions, today)))), today))));
const isListMark = (kind: string) => (LIST_MARK_KINDS as readonly string[]).includes(kind);

export async function settleFinalStep(
  turn: OpenTurn, kit: TurnKit, env: ModelEnv, state: ModelState,
  finalStep: Extract<TurnStep, { kind: "final" }>, round: number,
): Promise<"retry" | "done"> {
  const { client, admin, userId, req, deps, newId, replyDeadlineAt } = turn;
  const { profile, turnAbort, turnPorts } = kit, { context } = env;
  const recipeWidget = req.surface === "recipes";
  if (recipeWidget && finalStep.actions?.length) finalStep.actions = [];
  let scopeDropped: string | null = null, reminderDropped = false; const asks = wishes(askedFor(finalStep.actions ?? [], kit.blocks.today, req.trainingPlan));
  if (req.scope && finalStep.actions) {
    // Each mark on its own: one action can name the meal of this card and another one.
    const each = marksFirst(finalStep.actions), kept = actionsInScope(each, req.scope);
    if (kept.length < each.length) scopeDropped = scopeDropNotice(kept.length > 0);
    reminderDropped = each.some((a) => a.kind === "set_reminder" && !kept.includes(a));
    finalStep.actions = kept;
  }
  if (!reminderDropped && await settleReminders(turn, env, state, finalStep, round < TURN_LIMITS.maxToolCalls) === "retry") return "retry";
  if (round < TURN_LIMITS.maxToolCalls && needsRefusalCorrection({
    text: finalStep.text, actionCount: (finalStep.actions ?? []).length,
    answeredToolCalls: state.toolCalls.filter((c) => c.ok || !(c.error ?? "").startsWith(INVALID_ARGS_PREFIX)).length,
    ask: env.intent, alreadyCorrected: state.refusalCorrectionRequested,
  })) { state.refusalCorrectionRequested = true; state.transcript.push(REFUSAL_CORRECTION); return "retry"; }
  const post = state.blocks.find((b) => b.kind === "post_draft"), cardShown = state.blocks.some((b) => b.kind === "calendar_events");
  const vouched = remindsHere(turn.question, cardShown, finalStep.actions), reminds = vouched || remindersOn();
  // "Put dinner in my calendar and remind me at 5": the reminder says nothing about the dinner.
  const beside = vouched ? besideReminders(turn.question) : turn.question, both = beside !== turn.question;
  const talk = { said: beside, before: env.lastCoachMessage, card: env.calendarCard, acted: finalStep.actions?.some((a) => !both || (a.kind !== "set_reminder" && a.kind !== "delete_reminder")) || (!both && state.reminderRefused !== null), reminds, vouched };
  // Our own line about the reminder is true, so it stands apart from what is checked here.
  const whole = sanitiseReply(finalStep.text), ours = (vouched && (state.reminderSaid ?? state.reminderRefused)) || "", own = ours && whole.endsWith(ours) ? ours : "", said = whole.slice(0, whole.length - own.length).trim();
  const line = calendarLine(said, talk) ?? (both && !said ? leftOut(talk) : null);
  const free: FreeTalk = { ...env.calendar, today: turn.clock.date, said: turn.question, read: state.busyDays };
  const noLook = !state.busyDays.length && state.toolCalls.some((c) => c.name === "get_busy_times");
  if (round < TURN_LIMITS.maxToolCalls) {
    // "I added lunges" in a workout they get to read is no word about a calendar that nobody named.
    const justWorkout = line === null && hasWorkout(said, turn.question) && !/calend|agenda|remind|schedul|event/i.test(`${turn.question} ${said}`);
    // Both checks ask in one go, so that an answer that both doubt costs one more try.
    const calendar = !cardShown && !post && !justWorkout && !state.calendarCorrectionRequested && doubtsCalendar(said, talk), madeUp = claimsFree(said, free), time = !noLook && !state.freeCorrectionRequested && (madeUp || doubtsFree(said, free));
    if (calendar) { state.calendarCorrectionRequested = true; state.transcript.push(calendarCorrection(reminds)); }
    if (time) { state.freeCorrectionRequested = true; state.transcript.push(madeUp || free.state !== "connected" ? LOOK_FIRST : READ_FIRST); }
    if (calendar || time) return "retry";
  }
  if (cardShown) finalStep.text = [besideCalendar(said, talk, CALENDAR_READY), own].filter(Boolean).join(" ");
  else if (!post && line) finalStep.text = [besideCalendar(said, talk, line), own].filter(Boolean).join(" ");
  if (post) { finalStep.text = besidePost(sanitiseReply(finalStep.text), turn.question, postReady(post)); finalStep.suggestions = []; }
  else if (!cardShown && claimsPosted(sanitiseReply(finalStep.text), { said: turn.question, before: env.lastCoachMessage, card: env.postCard })) {
    if (round < TURN_LIMITS.maxToolCalls && !state.postCorrectionRequested) { state.postCorrectionRequested = true; state.transcript.push(env.postCard ? CARD_CORRECTION : POST_CORRECTION); return "retry"; }
    finalStep.text = besidePost(sanitiseReply(finalStep.text), turn.question, env.postCard ? ON_THE_CARD : NOT_POSTED);
  }
  if (state.blocks.some((b) => b.kind === "products")) { finalStep.text = besideProducts(sanitiseReply(finalStep.text), turn.question); finalStep.suggestions = []; }
  else {
    const said = sanitiseReply(finalStep.text), acts = finalStep.actions ?? [], talk = { said: turn.question, before: env.lastCoachMessage, card: env.shopCard, acted: acts.length > 0, listed: acts.some((a) => a.kind === "add_to_shopping_list") };
    const bought = claimsBought(said, talk), wrong = bought || namesPrice(said, talk);
    if ((wrong || doubtsBuy(said, talk)) && round < TURN_LIMITS.maxToolCalls && !state.buyCorrectionRequested) { state.buyCorrectionRequested = true; state.transcript.push(BUY_CORRECTION); return "retry"; }
    if (wrong) finalStep.text = withoutBuying(said, talk, env.shopCard ? ON_SHOP_CARD : bought ? NOT_BOUGHT : NO_PRICE);
  }
  if (state.suggestMessage && !state.composed.length && !(finalStep.actions ?? []).length
    && (state.toolCalls.every((c) => c.name === "suggest_options") || isGenericRefusal(finalStep.text))) {
    finalStep.text = state.suggestMessage;
  }
  const talked: FreeTalk = cardShown || post ? { ...free, line: post ? postReady(post) : CALENDAR_READY } : free;
  if ((noLook && asksTime(free)) || claimsFree(finalStep.text, talked)) finalStep.text = withoutFree(sanitiseReply(finalStep.text), talked);
  // Only an answer that is final keeps what it learned: a second try and one that comes too late keep nothing.
  const learned = env.memory ? learnFrom(finalStep.memory, { message: turn.question, lastCoach: env.lastCoachMessage ?? null, facts: env.memory }, newId) : NOTHING_LEARNED;
  state.learned = NOTHING_LEARNED;
  const routineNotices: string[] = [];
  const groundStarted = Date.now(), pendingActions = coordinateRoutine(askedFor(finalStep.actions ?? [], kit.blocks.today, req.trainingPlan), turn.question, routineNotices)
    // Without its text the coach asks what the note should say.
    .map((a) => (a.kind === "note_meal" && a.how !== "remove" && a.note && unsaidClaim(a.note, turn.question) ? { ...a, note: undefined } : a));
  let resolveGroundedLogged!: (value: LoggedIdentities) => void;
  const groundedLogged = new Promise<LoggedIdentities>((resolve) => { resolveGroundedLogged = resolve; });
  const loggedNames = pendingActions.flatMap((raw) => {
    const a = raw as { kind?: string; items?: { name?: unknown }[] };
    return a.kind === "log_meal" ? (a.items ?? []).flatMap((i) => typeof i.name === "string" ? [i.name] : []) : [];
  });
  state.replyScan = scanReply(turn, kit, state, sanitiseReply(finalStep.text),
    withoutListMarkMirrors(withoutShoppingMirrors(finalStep.suggestions ?? [], pendingActions), pendingActions),
    loggedNames, groundedLogged, pendingActions);
  const groundedFinal = await beforeDeadline(async () => {
    const grounded = await groundAndExpandActions(userId, pendingActions, profile, {
      routine: context?.routine, searchFoods: turnPorts.searchFoods, newActionId: newId, knownReminders: env.reminders, training: { plan: req.trainingPlan, today: kit.blocks.today },
      clock: { now: new Date(turn.clock.now), tz: turn.clock.tz },
      workoutsOn: async (uid, date) => (await import("@/lib/server/workouts")).listWorkouts(client, uid, date, date),
      loggedFoods: async (uid, entryId) => (await import("@/lib/server/logged-foods")).loggedFoods(client, uid, entryId),
      shopLines: async (uid) => (await import("@/lib/server/coach-shopping")).shopLinesNow(client, uid, kit.blocks.today),
      kitchen: async (uid, typed) => (await import("@/lib/server/coach-shopping")).kitchenNow(client, uid, typed),
      plannedMeal: async (uid, date, slot) => {
        const day = context?.day.date === date ? context.day : await (await import("@/lib/server/day-context")).buildDayContext(admin, uid, date, turn.clock.tz);
        return (await import("@/lib/server/planned-meal")).plannedMealOf(day, req.shownDay, slot);
      },
      sameNameRefIds: async (uid, name) => (await import("@/lib/server/catalog-names")).sameNameRefIds(client, admin, uid, name),
      knownEntries: context === null && !state.seenEntries.size && !(req.recentEntries?.length ?? 0) ? undefined
        : async () => new Map([...(context?.day.entries ?? []).map((e) => [e.entryId, `${e.name} at ${e.at}`] as const),
          ...state.seenEntries, ...(req.recentEntries ?? []).map((e) => [e.entryId, e.what] as const)]),
    });
    const judge = (rules: typeof profile) => applyGroundedActionPolicies(admin, userId, grounded.actions, rules);
    if (!state.composed.length && !grounded.actions.some(needsStamp)) return { grounded, policy: await judge(profile), rules: undefined };
    const judged = await judgeUnderRules({ client, userId, reading: kit.rulesReading, now: turn.now, deadlineAt: replyDeadlineAt, judge, cards: state.composed });
    return { grounded, policy: judged.value, rules: judged.rules };
  }, replyDeadlineAt);
  state.groundMs += Date.now() - groundStarted;
  if (groundedFinal === LATE) {
    resolveGroundedLogged({ names: new Set(), refs: new Set() }); turnAbort.abort();
    state.actions = []; state.logPolicyNotices = []; state.recipeRefusals = [];
    state.actionClarifications = [OUT_OF_TIME_GROUNDING]; state.groundingLate = true; state.rules = null;
    return "done";
  }
  if (!state.blocks.length && state.composed.length >= 2) state.blocks = validatedBlocks(hydrateComparison(newId(), state.composed));
  const gutAsk = pendingActions.find((a) => a.kind === "log_gut");
  if (!state.blocks.length && gutAsk) {
    state.blocks = validatedBlocks((await runDirectBlockTool("gut_checkin", { date: gutAsk.date }, env.blockContext)).block);
  }
  const gutCardShown = state.blocks.some((b) => b.kind === "gut_checkin");
  const { grounded, policy } = groundedFinal;
  state.rules = groundedFinal.rules;
  const skips = gateSkips({ actions: policy.actions, userText: turn.question, lastCoachMessage: env.lastCoachMessage ?? null,
    previewedThisTurn: state.toolCalls.some((c) => c.name === "preview_skip") });
  const series = markSeries(skips.actions, kit.blocks.today, context?.day.date === kit.blocks.today ? context.day.slots.flatMap((s) => (s.state === "eaten" ? [s.slot] : [])) : []);
  const list = withoutEarlyList(reviewRoutinePlan(series.actions, req.routineSharing));
  state.actions = list.actions;
  resolveGroundedLogged({ ...loggedFoodIdentities(policy.actions), notices: policy.logNotices,
    amounts: (text) => withLoggedAmounts(text, pendingActions, policy.actions),
    items: logItemsOf(policy.actions, context), mealTitles: plannedMealTitles(policy.actions),
    listMarks: policy.actions.flatMap((a) => "name" in a && isListMark(a.kind) ? [{ kind: a.kind, name: a.name }] : []) });
  state.logPolicyNotices = policy.logNotices;
  state.recipeRefusals = policy.recipeRefusals;
  const reply = sanitiseReply(finalStep.text), actions = state.actions;
  const proseNotices = routineProseNotices(reply, turn.question, actions, env.lastCoachMessage ?? null);
  const allRoutineNotices = [...routineNotices, ...proseNotices.filter((n) => !routineNotices.includes(n))];
  state.actionClarifications = [
    ...allRoutineNotices, ...grounded.clarifications.map((l) => l === GUT_CARD_TAP && !gutCardShown ? GUT_CARD_ABSENT : l),
    ...series.said, ...list.said, ...policy.recipeRefusals, ...(skips.dropped ? [SKIP_NOT_CONFIRMED] : []), ...(scopeDropped ? [scopeDropped] : []),
  ];
  if (allRoutineNotices.length) state.replyClaimDropped = true;
  const claimsAnyWrite = claimsSkip(reply) || claimsAction(reply) || claimsListMark(reply);
  if (scopeDropped && claimsAnyWrite) state.replyClaimDropped = true;
  // "Upper Body is on Wednesday now" claims a change too.
  if (wishes(actions) < asks) state.replyClaimDropped = true;
  const pendingList = pendingActions.filter((a) => isListMark(a.kind)), actualList = actions.filter((a) => isListMark(a.kind));
  const allListsGrounded = pendingList.length === actualList.length && pendingList.every((p) =>
    pendingList.filter((a) => a.kind === p.kind).length === actualList.filter((a) => a.kind === p.kind).length);
  const mismatchedList = hasMismatchedListConfirmation(reply, actions);
  if (!mismatchedList && pendingList.length && claimsListMark(withoutListMarkConfirmations(reply, actions), allListsGrounded)) {
    state.replyClaimDropped = true;
    if (!state.actionClarifications.length) state.actionClarifications.push("I could not confirm that list change. Please name the food and list again.");
  }
  if (mismatchedList) {
    state.replyClaimDropped = true;
    state.actionClarifications.push(...actions.flatMap((a) => isListMark(a.kind) ? [actionSpecFor(a.kind)!.fastPath!.reply(a)] : []));
  }
  if (skips.dropped && (claimsSkip(reply) || claimsAction(reply))) state.replyClaimDropped = true;
  if (recipeWidget && claimsAnyWrite) { state.actionClarifications = [...state.actionClarifications, RECIPE_WIDGET_NO_WRITE]; state.replyClaimDropped = true; }
  // "Removed." about a fact is no claim to have changed a meal.
  const claimed = withoutMemoryClaims(reply, learned, turn.question);
  const verdict = !state.actionClarifications.length && !actions.length && !recipeWidget && claimed.trim()
    ? await beforeDeadline(() => (deps.verifyReply ?? verifyReply)({ reply: claimed, actions, toolResults: state.toolCalls }, { userId }), replyDeadlineAt) : null;
  // One card fits under a reply, so beside another one no card for a food rule comes.
  const noSuchCard = promisesCard(claimed, env.lastCoachMessage ?? null) && !state.blocks.some((b) => b.kind === "dietary_profile_proposal") && (state.blocks.length > 0 || !(await proposes(kit, turn.question)));
  state.noSuchCard = noSuchCard;
  const planClaimed = claimsPlanChange(claimed, turn.question, req.trainingPlan) && (!hasWorkout(claimed, turn.question) || (!state.claimCorrectionRequested && mayMeanThePlan(claimed, turn.question, req.trainingPlan)));
  const claimFlagged = verdict !== null && ((verdict === LATE ? heuristic(claimed, actions) : verdict.flagged) || noSuchCard || planClaimed);
  if (state.claimCorrectionRequested) { state.learned = learned; state.claimWithoutAction = !state.actionClarifications.length && claimFlagged; return "done"; }
  if (!state.actionClarifications.length && claimFlagged) {
    if (round < TURN_LIMITS.maxToolCalls) {
      state.claimCorrectionRequested = true;
      state.transcript.push(noSuchCard ? NO_CARD_CORRECTION : "SYSTEM: Your reply claimed an action but `actions` was empty; reply again with the same final and the action in `actions`.");
      return "retry";
    }
    state.claimWithoutAction = true;
  }
  if (!state.claimCorrectionRequested && !recipeWidget && !actions.length && !state.composed.length
    && !(finalStep.suggestions ?? []).length && claimsChart(reply, state.blocks.length) && round < TURN_LIMITS.maxToolCalls) {
    state.claimCorrectionRequested = true;
    state.transcript.push("SYSTEM: Your reply refers to a chart or breakdown but no block came with it; reply again with the block, or without that reference.");
    return "retry";
  }
  state.learned = learned;
  return "done";
}
