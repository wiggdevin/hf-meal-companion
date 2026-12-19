"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig } from "motion/react";
import { AccountChanged, currentAccountOrNull, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { getDay, loadStore, saveStoreFor, upsertExtra, upsertFood } from "@/lib/store";
import { saveEatenSlot, saveItemOverride, saveMealEdit, saveSwap } from "@/lib/plan-day-client";
import { saveExtraNote } from "@/lib/log-note-client";
import { saveExtraTime } from "@/lib/log-time-client";
import { getMealOptions, isMealSlot, SLOT_LABELS } from "@/lib/meals";
import {
  dayHasPartialNutrition, entryMacros, generatedNotesForDay, planningSlotTarget, resolveDay, scaledSlotTarget,
} from "@/lib/resolve";
import { SYNCED_EVENT, targetsReadAt } from "@/lib/sync/client";
import { forgetLoggedEntry, LOG_QUEUED_EVENT, logEntryStates, retryUnsavedCommit } from "@/lib/log-commit-client";
import { localDateOf } from "@/lib/log-client";
import { savingElsewhere } from "@/lib/log/today-state";
import { readDeferred, retryDeferred } from "@/lib/log/picked-deferred";
import { outcomeFor } from "@/lib/log/outcome";
import { logAgain } from "@/lib/log/log-again";
import { canLogAgain } from "@/lib/log/recent-meals";
import { canCorrect, correctableItem, correctPortion, settleCardAmount } from "@/lib/log/correct-portion";
import { sameAsYesterdayKey, yesterdayInSlot } from "@/lib/log/quick-relog";
import { slotOnDay } from "@/lib/log/log-intent";
import { viewedLogAt } from "@/lib/log/viewed-at";
import { viewedDateFromSearch } from "@/lib/url-date";
import { captureActions, captureOverlayProps } from "@/lib/capture-client";
import { publicFeatureScan } from "@/lib/capture/public-flags";
import type { CaptureMethod } from "@/lib/capture/flags";
import { addCups, setCups } from "@/lib/water-client";
import { latestWins } from "@/lib/today/latest-wins";
import { useWaterLine } from "@/lib/today/water-and-weight";
import { useRebalancePanel } from "@/lib/rebalance/panel-client";
import { todayResolveInputs, type TodayLive } from "@/lib/today/resolve-inputs";
import { openSlotCard } from "@/lib/today/open-slot-card";
import { hasUnseenMark, sameMeal } from "@/lib/today/same-meal";
import { nextMeal } from "@/lib/today/board";
import { todayPageTitle } from "@/lib/today/page-title";
import { proteinShortfall, slotNote } from "@/lib/today/slot-notes";
import { COUNT_LOG_FAILURE } from "@/lib/today/count-log-once";
import { addedMealTime, clearMeal, nextMealSlot, removeMeal, restoreAddedMeal } from "@/lib/today/meal-actions";
import { slotIsReplaced, swapBaseMealId } from "@/lib/today/swap-base";
import { plannedRuleMark, RULES_TO_REVIEW, RULES_UNCHECKED } from "@/lib/rule-mark";
import { mergeTimeline } from "@/lib/today-timeline";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { useBodyCapability } from "@/lib/health/capability-client";
import { useTodayBody } from "@/lib/health/today-card";
import { fetchProposals, visibleProposal, type Fresh } from "@/lib/estimator-client";
import { fetchTargetState, settingsWithTargetRevision } from "@/lib/targets/client";
import { targetRevisionOn } from "@/lib/targets/revision";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { SUGGESTIONS_NEED_CONNECTION } from "@/lib/meals/snapshot";
import type { ProposalSummary } from "@/lib/api-types";
import type { TimingRun } from "@/lib/timing";
import type { BarcodeResponse } from "@/lib/barcode/client";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { Food } from "@/lib/foods";
import type { FoodComponent, LoggedFood, ResolvedDay, ResolvedSlot, SlotId } from "@/lib/types";
import DayTypeToggle from "@/components/DayTypeToggle";
import { formatMacro } from "@/components/nutrition/spec";
import LogNowButton from "@/components/today/LogNowButton";
import TodaySurface from "@/components/jados/Today";
import { labelAttempts, logLabelFood, settleLabelLog } from "@/components/LogFoodSheet.picks";
import { LoggedExtraCard } from "@/components/LoggedExtras";
import ShoppingTodayCard from "@/components/today/ShoppingTodayCard";
import type { PortionCorrection } from "@/components/NoteSheet";
import Sheet from "@/components/Sheet";
import TodayDayStrip from "@/components/TodayDayStrip";
import DayCard from "@/components/today/DayCard";
import DuplicateEntryCard from "@/components/today/DuplicateEntryCard";
import DayNutrients from "@/components/DayNutrients";
import InstallPrompt from "@/components/InstallPrompt";
import Notice from "@/components/ui/Notice";
import { useIdlePreload } from "@/components/ui/lazy-sheet";
import SlotCard, { SlotCardEnter, type SlotVariant } from "@/components/SlotCard";
import { useMealFavorites } from "@/components/today/useMealFavorites";
import { LogIntentWatcher, type LogRequest } from "@/components/today/useLogIntent";
import ProposalCard from "@/components/ProposalCard";
import OnboardingInvite from "@/components/Onboarding/OnboardingInvite";
import TodayTour from "@/components/tour/TodayTour";
import ActivityMismatchPrompt from "@/components/ActivityMismatchPrompt";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import DayCompleteControl from "@/components/today/DayCompleteControl";
import { useRelogBatches } from "@/components/today/useRelogBatches";
import RelogReceipts from "@/components/today/RelogReceipts";
import SameAsYesterday from "@/components/today/SameAsYesterday";
import { countLogged as countLoggedOnce } from "@/components/today/count-logged";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import SlotCook from "@/components/today/SlotCook";
import { useEligibleFoods } from "@/app/_today/use-eligible-foods";
import {
  AddFoodSheet, BarcodeScanSheet, CaptureSheet, computeSlotFocus, dayLabel, EditSlotSheet, fmtQty,
  LAZY_SHEETS, LogFoodSheet, MealSwapSheet, type MealUndo, NoteSheet, type NoteUndo, NutrientBreakdown,
  PlanSheet, RecipeEatenConfirm, sameAccount, ScanConfirmSheet, ScanReadySheet, ShellSkeleton,
  SwapSheet, withoutSlotOverride, onWindowEvents,
} from "@/app/_today/helpers";

export default function Today() {
  useIdlePreload(LAZY_SHEETS);
  const [mounted, setMounted] = useState(false);
  const [viewedDate, setViewedDate] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const [tick, setTick] = useState(0);
  const lastSyncIso = useRef("");
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    const nowDate = new Date();
    lastSyncIso.current = localDateOf(nowDate);
    setViewedDate(viewedDateFromSearch(window.location.search, lastSyncIso.current));
    setNowMs(nowDate.getTime()); setMounted(true);
    const syncClock = () => {
      const fresh = new Date(), freshIso = localDateOf(fresh), prevIso = lastSyncIso.current;
      lastSyncIso.current = freshIso; setNowMs(fresh.getTime());
      if (prevIso !== freshIso) setViewedDate((v) => v === prevIso ? freshIso : v);
    };
    const onVisible = () => { if (document.visibilityState === "visible") syncClock(); };
    const interval = window.setInterval(syncClock, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    const off = onWindowEvents([["focus", onVisible], [SYNCED_EVENT, refresh]]);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); off(); };
  }, [refresh]);
  if (!mounted) return <ShellSkeleton />;
  return <TodayContent viewedDate={viewedDate} setViewedDate={setViewedDate} nowMs={nowMs} tick={tick} refresh={refresh} />;
}

function TodayContent({ viewedDate, setViewedDate, nowMs, tick, refresh }: {
  viewedDate: string; setViewedDate: (date: string) => void; nowMs: number; tick: number; refresh: () => void;
}) {
  const recipeAccess = useRecipeAccess();
  const todayFeedback = useActionFeedback();
  const dismissToday = todayFeedback.dismiss;
  const relogs = useRelogBatches(refresh);
  const [labelLog] = useState(labelAttempts);
  const dayControlsRef = useRef<HTMLDetailsElement>(null);
  const planInputs = useRef<(date: string) => ReturnType<typeof resolveDay>>(() => { throw new Error("not mounted"); });
  const waterSets = useRef(new Map<string, (next: { account: AccountHandle; cups: number }) => Promise<void>>());

  const [swapSlot, setSwapSlot] = useState<SlotId | null>(null), [editSlot, setEditSlot] = useState<SlotId | null>(null);
  const [planSlot, setPlanSlot] = useState<SlotId | null>(null), [planOpening, setPlanOpening] = useState(0);
  const [planMode, setPlanMode] = useState<"plan" | "log">("plan"), [logOpen, setLogOpen] = useState<"food" | "meal" | null>(null);
  const [logSlot, setLogSlot] = useState<SlotId | null>(null), [handoffSlot, setHandoffSlot] = useState<SlotId | null>(null);
  const [openEntry, setOpenEntry] = useState<string | null>(null), [breakdownEntry, setBreakdownEntry] = useState<string | null>(null);
  const [labelOpen, setLabelOpen] = useState(false), [scanOpen, setScanOpen] = useState(false);
  const [scanReady, setScanReady] = useState(false), [scanResult, setScanResult] = useState<BarcodeResponse | null>(null);
  const [scanRun, setScanRun] = useState<TimingRun | null>(null), [captureMode, setCaptureMode] = useState<CaptureMethod | null>(null);
  const [recipeEating, setRecipeEating] = useState<AcceptedRecipeSelection | null>(null);
  const [pendingProposal, setPendingProposal] = useState<Fresh<ProposalSummary[]> | null>(null);
  const [elsewhere, setElsewhere] = useState<{ date: string; count: number } | null>(null), [targetsRead, setTargetsRead] = useState(false);
  const [entryStates, setEntryStates] = useState({
    pending: new Set<string>(), stale: new Set<string>(), unsaved: new Set<string>(), lost: new Set<string>(),
  });

  const { starterGate, eligibleFoodIds, suggestionsOffline, openVerdicts, checkingRules, retryStarter } =
    useEligibleFoods(viewedDate, nowMs, refresh);
  const { accepted, acceptedError, clearAccepted } = useAcceptedRecipes(viewedDate, recipeAccess.enabled);
  const mealFavorites = useMealFavorites({ eligible: eligibleFoodIds, feedback: todayFeedback });
  const { water, rereadWater } = useWaterLine(viewedDate, true);
  const bodyCapability = useBodyCapability();
  const bodyRead = useTodayBody(viewedDate, bodyCapability === "enabled");

  useEffect(() => { if (labelOpen) labelLog.opened(); }, [labelOpen, labelLog]);
  useEffect(() => onAccountGone(() => { dismissToday(); clearAccepted(); setRecipeEating(null); }), [dismissToday, clearAccepted]);
  useEffect(() => {
    let live = true;
    const read = () => {
      void logEntryStates().then((s) => { if (live) setEntryStates(s); });
      if (viewedDate) void savingElsewhere(viewedDate).then((found) => { if (live) setElsewhere(found); });
    };
    const readTargets = () => {
      const account = currentAccountOrNull();
      if (account) void targetsReadAt(account).then((at) => { if (live) setTargetsRead(at !== null); }, () => undefined);
    };
    read(); readTargets();
    const off = onWindowEvents([[SYNCED_EVENT, read], [LOG_QUEUED_EVENT, read], [SYNCED_EVENT, readTargets]]);
    return () => { live = false; off(); };
  }, [viewedDate]);
  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let live = true;
    void fetchProposals(h).then((r) => { if (live) setPendingProposal(r); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const live: TodayLive = useMemo(() => ({
    eligibleFoodIds: eligibleFoodIds ?? undefined, accepted,
    recipeAccessEnabled: recipeAccess.enabled, ruleReviewReady: starterGate === "ready",
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [eligibleFoodIds, accepted, recipeAccess.enabled, starterGate, openVerdicts]);
  const rebalancePanel = useRebalancePanel(viewedDate, live);
  // A20: explicit deps on useLayoutEffect so it only rebinds when `live` changes.
  useLayoutEffect(() => {
    planInputs.current = (date) => resolveDay(...todayResolveInputs(loadStore(), date, live).args);
  }, [live]);

  // A20: memoize store snapshot & heavy render-time computations (resolveDay, generatedNotes, targets).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => loadStore(), [tick, viewedDate]);
  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const todayIso = localDateOf(now);
  const isToday = viewedDate === todayIso;
  const { store: planStore, resolved } = useMemo(() => {
    const built = todayResolveInputs(store, viewedDate, live);
    return { store: built.store, resolved: resolveDay(...built.args) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, tick, viewedDate, live]);
  const dayTotals = useMemo(() => ({
    consumed: resolved.consumed, targets: resolved.targets, partial: dayHasPartialNutrition(resolved),
    loggedSlots: resolved.extras.flatMap((e) => e.slot ? [e.slot] : []),
  }), [resolved]);
  const generatedNotes = useMemo(() => starterGate === "ready"
    ? generatedNotesForDay(planStore, viewedDate, eligibleFoodIds ?? undefined) : null,
  [starterGate, planStore, viewedDate, eligibleFoodIds]);
  const logDay = useMemo(() => viewedDate > todayIso
    ? resolveDay(planStore, todayIso, 0, eligibleFoodIds ?? undefined) : resolved,
  [viewedDate, todayIso, planStore, eligibleFoodIds, resolved]);
  const logProjection = useMemo(() => ({ consumed: logDay.consumed, targets: logDay.targets }), [logDay]);
  const timeline = useMemo(() => mergeTimeline(resolved.slots, resolved.extras), [resolved.slots, resolved.extras]);
  const swapTarget = useMemo(() => swapSlot
    ? scaledSlotTarget(withoutSlotOverride(store, viewedDate, swapSlot), viewedDate, resolved.dayType, swapSlot)
    : undefined, [store, viewedDate, resolved.dayType, swapSlot]);
  const planTarget = useMemo(() => planSlot ? planningSlotTarget(store, viewedDate, resolved.dayType, planSlot) : undefined,
  [store, viewedDate, resolved.dayType, planSlot]);
  const editTarget = useMemo(() => editSlot ? scaledSlotTarget(store, viewedDate, resolved.dayType, editSlot) : undefined,
  [store, viewedDate, resolved.dayType, editSlot]);

  const nowM = isToday ? now.getHours() * 60 + now.getMinutes() : -1;
  const { currentSlotId, focusSlotId, focusLabel } = computeSlotFocus(resolved.slots, isToday, nowM);
  const firstSlot: SlotId = currentSlotId ?? resolved.slots[0]?.slot ?? "meal-1";
  const captureSlot: SlotId = handoffSlot ?? firstSlot;
  const rulesHold = starterGate === "unavailable" ? RULES_UNCHECKED : starterGate === "review" ? RULES_TO_REVIEW : null;
  const proteinShort = proteinShortfall(generatedNotes);
  const proposal = visibleProposal(pendingProposal);
  const { title, eyebrow } = todayPageTitle(viewedDate, todayIso);
  const addMealCtrl = todayFeedback.controlPropsFor("meal:add");
  const slotById = (id: SlotId) => resolved.slots.find((s) => s.slot === id);
  const activeSlot = swapSlot ? slotById(swapSlot) : undefined;
  const swapOverride = swapSlot ? getDay(viewedDate)?.itemOverrides?.[swapSlot] : undefined;
  const staleFor = (account: AccountHandle | null) => () => currentAccountOrNull()?.epoch !== account?.epoch;
  const refreshIf = (account: AccountHandle | null) => { if (currentAccountOrNull()?.epoch === account?.epoch) refresh(); };
  const confirmLogged = (saved?: string) => todayFeedback.notify({ tone: "success", message: saved ?? "Logged." });
  const logAtFor = (slotId: SlotId) => viewedLogAt(viewedDate, todayIso, slotById(slotId)?.time);
  const noteOf = (date: string, id: string) => getDay(date)?.extras?.find((x) => x.id === id)?.note ?? "";
  const plannedComponents = (slot: SlotId) =>
    resolveDay(withoutSlotOverride(store, viewedDate, slot), viewedDate, 0, eligibleFoodIds ?? undefined)
      .slots.find((s) => s.slot === slot)?.components ?? [];
  const editMeal = async (slot: SlotId, baseMealId: string | null, patch: Omit<Parameters<typeof saveMealEdit>[3], "planned">) => {
    await saveMealEdit(viewedDate, slot, baseMealId, { ...patch, planned: plannedComponents(slot) }); refresh();
  };
  const openCardPanel = (open: () => void) => {
    setPlanSlot(null); setSwapSlot(null); setEditSlot(null); setLogSlot(null); setLogOpen(null); open();
  };
  const openLogRequest = ({ open, slot }: LogRequest): void => {
    const daySlot = slotOnDay(slot, resolved.slots);
    if (open.kind === "sheet") { openCardPanel(() => { setLogSlot(daySlot); setLogOpen("food"); }); return; }
    setHandoffSlot(daySlot);
    if (open.kind === "scan") setScanReady(true); else setCaptureMode(open.method);
  };

  // A08 (P0): capture AccountHandle before await and persist via saveStoreFor.
  async function onProposalDecided(decision: "approve" | "reject") {
    setPendingProposal(null);
    if (decision !== "approve") return;
    const account = currentAccountOrNull();
    if (!account) return;
    const state = await fetchTargetState();
    if (!isCurrent(account) || state.status !== "ready" || !state.target.revision) return;
    const current = loadStore();
    saveStoreFor(account, { ...current, settings: settingsWithTargetRevision(current.settings, state.target.revision) });
    refresh();
  }

  async function toggleEaten(slotId: SlotId, eat: boolean) {
    const changedAt = new Date().toISOString();
    const slot = slotById(slotId);
    const selected = recipeAccess.enabled && accepted?.date === viewedDate && eat
      ? accepted.rows.find((r) => r.localDate === viewedDate && r.slotId === slotId && slot?.meal?.id === `recipe:${r.recipeRevisionId}`)
      : null;
    if (selected) { setRecipeEating(selected); return; }
    const generated = slot?.meal?.id && /^(suggested|recipe):/.test(slot.meal.id) && slot.components.length
      ? { baseMealId: slot.meal.id, title: slot.meal.name, components: slot.components } : undefined;
    const date = viewedDate, account = currentAccountOrNull(), wasEaten = !eat, label = slot?.label ?? SLOT_LABELS[slotId];
    await todayFeedback.run(async () => {
      await saveEatenSlot(date, slotId, wasEaten ? null : changedAt, changedAt, generated);
      if (sameAccount(account)) refresh();
    }, { kind: "commit", queue: true, key: `eaten:${slotId}`, stale: () => !sameAccount(account),
      successMessage: wasEaten ? `${label} marked not eaten.` : `${label} marked eaten.`,
      failureMessage: (cause) => cause instanceof Error ? cause.message : "The eaten mark did not save.",
      undo: { action: () => {
        if (!sameAccount(account)) return;
        if (Boolean(getDay(date)?.eaten?.[slotId]) !== wasEaten) void toggleEaten(slotId, wasEaten);
        else todayFeedback.notify({ tone: "error", message: "This meal changed again. The earlier change cannot be undone." });
      } } });
  }
  const atTap = (id: SlotId) => {
    const find = (d: ResolvedDay) => d.slots.find((item) => item.slot === id);
    return { shown: find(resolved), fresh: find(planInputs.current(viewedDate)) };
  };
  const mealMoved = (fresh: ResolvedSlot | undefined) => {
    refresh();
    if (!fresh?.eaten) todayFeedback.notify({ tone: "error", message: "This meal changed. Look at it again before you log it." });
  };
  function logPlanned(slotId: SlotId) {
    const { shown, fresh } = atTap(slotId);
    const marked = [shown, fresh].some((slot) => slot && plannedRuleMark(slot));
    const checking = checkingRules.current || (eligibleFoodIds instanceof StampedEligibleSet && eligibleFoodIds.isProvisional);
    if (marked || rulesHold || checking) {
      refresh(); openSlotCard(slotId);
      if (!marked && !rulesHold) todayFeedback.notify({ tone: "changed", message: "Still checking your food rules." });
    } else if (!sameMeal(shown, fresh)) mealMoved(fresh);
    else void toggleEaten(slotId, true);
  }
  function toggleFromCard(slotId: SlotId) {
    const { shown, fresh } = atTap(slotId);
    if (shown?.eaten) void toggleEaten(slotId, false);
    else if (!shown || !fresh || !sameMeal(shown, fresh)) mealMoved(fresh);
    else if (hasUnseenMark(shown, fresh)) { refresh(); openSlotCard(slotId); }
    else void toggleEaten(slotId, true);
  }

  function logFood(entry: LoggedFood, date?: string, notice?: string, saved?: string) {
    upsertExtra(date ?? viewedDate, entry); setLogOpen(null); refresh();
    if (notice) todayFeedback.notify({ tone: "error", message: notice }); else confirmLogged(saved);
  }
  function unlogFood(id: string) { void forgetLoggedEntry(viewedDate, id); setOpenEntry(null); refresh(); }
  async function logEntryAgain(entry: LoggedFood) {
    setOpenEntry(null);
    try {
      const done = await logAgain(entry);
      if (!done || done.result.status === "owned_elsewhere") return;
      const outcome = outcomeFor(done.result);
      if (!outcome.keep) { todayFeedback.notify({ tone: "error", message: outcome.message ?? "That did not log. Try again." }); return; }
      refresh();
      if (outcome.message) todayFeedback.notify({ tone: "changed", message: outcome.message });
      else confirmLogged(done.date === todayIso ? "Logged again for today." : "Logged again.");
    } catch (e) {
      if (!(e instanceof AccountChanged)) todayFeedback.notify({ tone: "error", message: "That did not log. Try again." });
    }
  }
  function correctionFor(entry: LoggedFood): PortionCorrection | undefined {
    const item = correctableItem(entry), account = currentAccountOrNull();
    if (!item || !account) return undefined;
    const shown = { entryId: entry.id, date: viewedDate, item };
    return {
      item, storedNote: () => noteOf(shown.date, shown.entryId),
      report: (message) => { if (isCurrent(account)) todayFeedback.notify(message); },
      supported: async () => {
        const yes = await canCorrect(account, shown);
        if (yes) void settleCardAmount(account, shown).then(refresh, () => undefined);
        return yes;
      },
      correct: async (grams) => {
        const outcome = await correctPortion(account, shown, grams);
        if (outcome.status === "removed") setOpenEntry((open) => open === entry.id ? null : open);
        refresh(); return outcome;
      },
    };
  }
  async function undoNote(session: NoteUndo) {
    if (!sameAccount(session.account)) return;
    if (noteOf(session.date, session.id) !== session.after) {
      todayFeedback.notify({ tone: "error", message: "This note changed again. The earlier note cannot be restored." }); return;
    }
    await todayFeedback.run(async () => {
      await saveExtraNote(session.date, session.id, session.before); refreshIf(session.account);
    }, { kind: "change", queue: true, key: `note:${session.id}`, stale: staleFor(session.account),
      successMessage: "Note restored.", failureMessage: "Undo did not save. Try again." });
  }
  async function saveSlotEdit(slot: SlotId, components: FoodComponent[] | null, note?: string, time?: string) {
    const cur = slotById(slot);
    const changed = components === null || JSON.stringify(components) !== JSON.stringify(cur?.components ?? []);
    await editMeal(slot, cur?.meal?.id ?? null, { components: changed ? components : undefined, note, time });
  }
  async function changeMeal(slot: SlotId, kind: "clear" | "delete") {
    const account = currentAccountOrNull();
    if (!account) return;
    const date = viewedDate, day = getDay(date), visible = slotById(slot);
    if (day?.eaten?.[slot] || visible?.eaten) {
      todayFeedback.notify({ tone: "error", message: "Mark this meal not eaten before clearing or deleting it." }); return;
    }
    const before = day?.itemOverrides?.[slot];
    const applied = kind === "clear" ? clearMeal(before, visible?.meal?.id ?? null) : removeMeal(before, visible?.meal?.id ?? null);
    const pending: MealUndo = { account, date, slot, before, applied };
    await todayFeedback.run(async () => {
      const saved = await saveItemOverride(date, slot, applied);
      pending.applied = saved.itemOverrides?.[slot] ?? applied; refreshIf(account);
    }, { kind: "change", queue: true, key: `meal:${slot}`, stale: staleFor(account),
      successMessage: `${SLOT_LABELS[slot]} ${kind === "clear" ? "cleared" : "deleted"}`,
      failureMessage: "That change did not save. Try again.", undo: { action: () => void undoMeal(pending) } });
  }
  async function undoMeal(pending: MealUndo) {
    if (!sameAccount(pending.account)) return;
    if (JSON.stringify(getDay(pending.date)?.itemOverrides?.[pending.slot]) !== JSON.stringify(pending.applied)) {
      todayFeedback.notify({ tone: "error", message: "This meal changed again. The earlier change cannot be undone." }); return;
    }
    await todayFeedback.run(async () => {
      await saveItemOverride(pending.date, pending.slot, pending.before ?? null); refreshIf(pending.account);
    }, { kind: "change", queue: true, key: `meal:${pending.slot}`, stale: staleFor(pending.account),
      failureMessage: "Undo did not save. Try again." });
  }
  async function addMeal() {
    const account = currentAccountOrNull();
    const slot = account ? nextMealSlot(store, viewedDate, resolved.dayType) : null;
    if (!account || !slot) return;
    const override = restoreAddedMeal(getDay(viewedDate)?.itemOverrides?.[slot], addedMealTime(resolved.slots));
    await todayFeedback.run(async () => {
      await saveItemOverride(viewedDate, slot, override); refreshIf(account);
    }, { kind: "change", queue: true, key: "meal:add", failureMessage: "Meal could not be added. Try again.",
      stale: staleFor(account) });
  }
  async function slotLogged(slotId: SlotId, filed: string) {
    const account = currentAccountOrNull();
    refresh();
    if (account) await countLoggedOnce(account, slotId, filed, {
      dayOf: getDay, planFor: (date) => planInputs.current(date),
      saveOverride: saveItemOverride, saveEaten: (date, slot, at) => saveEatenSlot(date, slot, at, at), onChanged: refresh,
      onFailed: (retry) => todayFeedback.notify({ tone: "error", message: COUNT_LOG_FAILURE, action: { label: "Try again", action: retry } }),
    });
  }
  async function retryLogged(id: string) {
    const account = currentAccountOrNull();
    const deferred = account ? await readDeferred(account, id) : undefined;
    let nothingSent = false;
    await todayFeedback.run(async () => {
      if (account && deferred?.refused) {
        const result = await retryDeferred(account, id); refresh();
        if (result.status === "gone" || result.status === "offline") throw new Error(result.reason);
        return;
      }
      const result = await retryUnsavedCommit(id); nothingSent = result === null; refresh();
      const outcome = result ? outcomeFor(result) : null;
      if (outcome && !outcome.keep) throw new Error(outcome.message ?? "That did not save. Try again.");
    }, { kind: "commit", queue: true, key: `retry:${id}`,
      stale: () => nothingSent || currentAccountOrNull()?.epoch !== account?.epoch,
      failureMessage: (cause) => cause instanceof Error ? cause.message : "That did not save. Try again." });
  }
  function selectDate(date: string) {
    setRecipeEating(null); setViewedDate(date);
    const url = new URL(window.location.href); url.searchParams.set("d", date);
    window.history.replaceState(window.history.state, "", url);
  }
  const logFromLabel = (food: Food) => labelLog.submit((isCurrentSheet) => logLabelServing(food, isCurrentSheet));
  async function logLabelServing(food: Food, isCurrentSheet: () => boolean): Promise<string | void> {
    upsertFood(food);
    const logged = await logLabelFood(food, captureSlot, logAtFor(captureSlot));
    return settleLabelLog(logged, {
      viewedDate, close: () => { if (isCurrentSheet()) setLabelOpen(false); }, refresh, confirmLogged, notify: todayFeedback.notify,
    });
  }
  async function logWater() { await addCups(viewedDate, 1); await rereadWater(); refresh(); }
  async function setWater(cups: number) {
    const account = currentAccountOrNull();
    if (!account) return;
    let set = waterSets.current.get(viewedDate);
    if (!set) {
      set = latestWins(async (next: { account: AccountHandle; cups: number }) => {
        if (isCurrent(next.account)) await setCups(viewedDate, next.cups, next.account);
      });
      waterSets.current.set(viewedDate, set);
    }
    await set({ account, cups });
    if (isCurrent(account)) { await rereadWater(); refresh(); }
  }

  function cardAttachment(id: SlotId): ReactNode {
    if (planSlot === id) {
      const planned = slotById(id);
      return planned ? <PlanSheet key={`plan-${planOpening}-${viewedDate}-${id}`} date={viewedDate} slot={planned}
        mode={planMode} target={planTarget} onLogged={(filed) => void slotLogged(id, filed)}
        onClose={() => setPlanSlot(null)} onPlaced={refresh} /> : null;
    }
    if (swapSlot === id && activeSlot?.meal && isMealSlot(swapSlot)) return <MealSwapSheet
      key={`swap-${viewedDate}-${swapSlot}-${activeSlot.time}`} slot={activeSlot} date={viewedDate} target={swapTarget}
      foods={store.foods} currentOverride={slotIsReplaced(swapOverride, activeSlot.meal.id)}
      onSelect={(o) => editMeal(swapSlot, swapBaseMealId(activeSlot.meal?.id), { components: o.components, title: o.name })}
      onReset={() => editMeal(swapSlot, swapBaseMealId(activeSlot.meal?.id), { components: null, title: null })}
      onEdit={() => { setEditSlot(swapSlot); setSwapSlot(null); }} onClose={() => setSwapSlot(null)} />;
    if (swapSlot === id && activeSlot?.meal) return <SwapSheet key={swapSlot} slot={swapSlot}
      options={getMealOptions(resolved.dayType, swapSlot)} currentMealId={activeSlot.meal.id}
      isDefaultPick={!getDay(viewedDate)?.swaps?.[swapSlot]}
      onSelect={(mealId) => { void saveSwap(viewedDate, swapSlot, mealId).then(() => { setSwapSlot(null); refresh(); }); }}
      onUseRotation={() => { void saveSwap(viewedDate, swapSlot, null).then(() => { setSwapSlot(null); refresh(); }); }}
      onClose={() => setSwapSlot(null)} />;
    if (editSlot === id) {
      const edited = slotById(editSlot);
      return <EditSlotSheet key={`edit-${editSlot}-${viewedDate}`} open label={SLOT_LABELS[editSlot]}
        planned={edited?.components ?? []} override={getDay(viewedDate)?.itemOverrides?.[editSlot]}
        target={editTarget} projection={{ consumed: resolved.consumed, targets: resolved.targets }}
        replaced={edited?.eaten ? edited.macros : undefined} ruleMarks={edited?.componentRuleMarks}
        foods={store.foods} note={getDay(viewedDate)?.notes?.[editSlot]} time={edited?.time}
        onSwap={(isMealSlot(editSlot) || getMealOptions(resolved.dayType, editSlot).length > 1)
          ? () => { setSwapSlot(editSlot); setEditSlot(null); } : undefined}
        onSave={(components, note, time) => saveSlotEdit(editSlot, components, note, time)}
        onClose={() => setEditSlot(null)} />;
    }
    if (logOpen && logSlot === id) return <LogFoodSheet key={`log-${logOpen}-${id}`} mode={logOpen}
      mine={store.foods} slot={id} projection={logProjection} onAdd={logFood} at={logAtFor(id)}
      onSomethingElse={() => { setHandoffSlot(id); setLogOpen(null); setLogSlot(null); setLabelOpen(true); }}
      onClose={() => { setLogOpen(null); setLogSlot(null); }} days={store.days} onRelog={relogs.start} relogPending={relogs.pending}
      {...captureOverlayProps((m) => { setHandoffSlot(id); setCaptureMode(m); }, () => { setHandoffSlot(id); setScanOpen(true); })} />;
    return null;
  }

  const openE = openEntry ? resolved.extras.find((x) => x.id === openEntry) : undefined;
  const breakE = breakdownEntry ? resolved.extras.find((x) => x.id === breakdownEntry) : undefined;
  const currentAccepted = recipeEating && accepted?.date === recipeEating.localDate
    ? accepted.rows.find((r) => r.localDate === recipeEating.localDate && r.slotId === recipeEating.slotId) ?? null : null;

  return (
    <MotionConfig reducedMotion="user">
      <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-4">
        <Suspense fallback={null}>
          <LogIntentWatcher enabled={{ methods: captureActions().map((a) => a.method), scan: publicFeatureScan() }} onOpen={openLogRequest} />
        </Suspense>
        <TodaySurface key={viewedDate} day={resolved} store={store} live={live} today={todayIso}
          health={bodyRead} bodyEnabled={bodyCapability === "enabled"} water={water} minutes={isToday ? nowM : null}
          onDate={selectDate} onEntry={setOpenEntry} title={title} eyebrow={eyebrow}
          onToday={isToday ? undefined : () => selectDate(todayIso)}
          needsTargets={targetsRead && targetRevisionOn(store.settings, undefined) === null}
          hold={rulesHold} onLogMeal={logPlanned} logMealControl={(s) => todayFeedback.controlPropsFor(`eaten:${s}`)}
          logButton={(wide) => <LogNowButton onOpen={() => openCardPanel(() => { setLogSlot(focusSlotId); setLogOpen("food"); })}
            wide={wide} opensDialog={!focusSlotId} panelOpen={logOpen !== null} />}
          onScan={publicFeatureScan() ? () => { setHandoffSlot(null); setScanReady(true); } : undefined}
          onWater={() => {
            const c = dayControlsRef.current; if (!c) return;
            c.open = true; c.scrollIntoView({ block: "start" });
            c.querySelector<HTMLButtonElement>("[data-cup-control]")?.focus({ preventScroll: true });
          }} />
        <details id="day-controls" ref={dayControlsRef}>
          <summary>Calendar, water and day settings</summary>
          <div className="flex flex-col gap-4">
            <div className="flex min-w-0 items-center justify-end gap-2 px-1">
              <DayTypeToggle key={viewedDate} date={viewedDate} quickMeals={resolved.isFloorDay}
                dayType={resolved.dayType} override={getDay(viewedDate)?.dayTypeOverride} onSaved={refresh} />
              <Link href={isToday ? "/week" : `/week?d=${viewedDate}`} aria-label="Open the Week screen"
                className="tap flex h-11 shrink-0 items-center whitespace-nowrap rounded-full border-hairline border px-4 text-caption font-semibold text-charcoal">Week</Link>
            </div>
            <DayCard calendar={<TodayDayStrip date={viewedDate} today={todayIso} store={store} onSelect={selectDate} live={live} />}
              overview={{
                date: viewedDate, today: todayIso, when: isToday ? "today" : viewedDate < todayIso ? "past" : "future",
                dayType: resolved.dayType, targets: resolved.targets, consumed: resolved.consumed,
                partial: dayHasPartialNutrition(resolved), water, onAddCup: () => void logWater(),
                onSetCups: (cups) => void setWater(cups), rebalance: rebalancePanel, onOpenSlot: openSlotCard,
                next: nextMeal(resolved.slots, isToday ? nowM : null, rulesHold),
                planned: resolved.slots.filter((s) => s.meal !== null).length,
                eaten: resolved.slots.filter((s) => s.meal !== null && s.eaten).length,
                onMarkEaten: logPlanned, markEatenControl: (slot) => todayFeedback.controlPropsFor(`eaten:${slot}`),
                store: planStore, eligibleIds: eligibleFoodIds ?? undefined, onSelectDate: selectDate,
                body: { ...bodyRead, capability: bodyCapability },
              }} />
          </div>
        </details>
        <DuplicateEntryCard date={viewedDate} extras={resolved.extras} feedback={todayFeedback} />
        <DayNutrients day={resolved} accountId={currentAccountOrNull()?.userId ?? null} />
        <OnboardingInvite localState={{ firstOpenedAt: store.firstOpenedAt, onboardedAt: store.settings.onboardedAt }} now={now} />
        <TodayTour onboardedAt={store.settings.onboardedAt} />
        {elsewhere && (
          <div className="shell"><button type="button" onClick={() => selectDate(elsewhere.date)} className="tap w-full text-left">
            <p className="surface px-5 py-4 text-tiny font-normal leading-body-sm text-graphite">
              <span className="font-normal text-charcoal">
                {elsewhere.count} meal{elsewhere.count === 1 ? "" : "s"} from {dayLabel(elsewhere.date, todayIso)}
              </span> still saving. Tap to see {elsewhere.count === 1 ? "it" : "them"}.
            </p>
          </button></div>
        )}
        {resolved.isFloorDay && (
          <div className="shell" role="status"><p className="surface px-5 py-4 text-tiny font-normal leading-body-sm text-graphite">
            <span className="font-normal text-charcoal">Quick meals on.</span> Suggested meals use foods ready in
            about 15 minutes when they still fit your targets. Change this in Day type.
          </p></div>
        )}
        {proposal && <ProposalCard proposal={proposal} offline={pendingProposal?.stale ?? false}
          asOf={pendingProposal?.stale ? pendingProposal.asOf : undefined} onDecided={onProposalDecided} feedback={todayFeedback} />}

        <section className="flex flex-col gap-4 pb-8" aria-label="Today's plan">
          <div className="plan-title">
            <h2 className="section-title m-0 px-1 text-heading-sm leading-heading-sm">Your suggested meal plan</h2>
            <Link href="/foods" prefetch={false}>Foods</Link>
          </div>
          {recipeAccess.enabled && acceptedError && <Notice tone="error" title={acceptedError}
            action={{ label: "Retry", onClick: () => window.dispatchEvent(new Event("recipe-plan-accepted")) }} />}
          {starterGate === null && <p role="status" className="surface m-0 px-4 py-3 text-caption text-graphite">
            Checking your foods and food rules…
          </p>}
          {starterGate === "review" && <a href="/foods#avoids" data-tone="attention"
            className="notice-attention tap flex min-h-11 items-center gap-3 px-4 py-3 text-caption">
            <span className="notice-attention-mark" aria-hidden="true">!</span>
            <span className="flex-1">Review your food rules in Foods › Avoids to see meal suggestions.</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
          </a>}
          {starterGate === "unavailable" && (suggestionsOffline
            ? <Notice tone="info" title={SUGGESTIONS_NEED_CONNECTION} action={{ label: "Try again", onClick: retryStarter }} />
            : <Notice tone="attention" title="We couldn’t verify your food rules. Try again when you’re online."
              action={{ label: "Retry", onClick: retryStarter }} />)}
          {!recipeAccess.enabled && proteinShort && <Notice tone="attention" title={<>
            {proteinShort.available} eligible {proteinShort.available === 1 ? "protein" : "proteins"} for{" "}
            {proteinShort.required} {proteinShort.required === 1 ? "meal" : "meals"}. Star a protein you like in{" "}
            <a href="/foods#eats" className="underline underline-offset-2">Foods › Favorites</a>.
          </>} />}
          {!recipeAccess.enabled && starterGate === "ready" && eligibleFoodIds?.size === 0 && !proteinShort && (
            <Notice tone="attention"
              title="No meal suggestions yet: none of your Favorites could be checked against your food rules. Check Foods › Avoids, or star a few Favorites." />
          )}
          {timeline.map((item, index) => {
            if (item.kind === "extra") return (
              <SlotCardEnter key={item.key} index={index}>
                <LoggedExtraCard entry={item.entry} pending={entryStates.pending.has(item.entry.id)}
                  stale={entryStates.stale.has(item.entry.id)} unsaved={entryStates.unsaved.has(item.entry.id)}
                  lost={entryStates.lost.has(item.entry.id)} onRetry={(id) => { void retryLogged(id); }}
                  retryState={todayFeedback.phaseFor(`retry:${item.entry.id}`)} onOpen={setOpenEntry}
                  onDetails={setBreakdownEntry} onTimeChange={(time) => saveExtraTime(viewedDate, item.entry.id, time).then(refresh)} />
              </SlotCardEnter>
            );
            const slot = item.slot;
            const note = slotNote(slot, planStore.days[viewedDate], generatedNotes);
            const yesterday = viewedDate <= todayIso ? yesterdayInSlot(store.days, viewedDate, slot.slot) : null;
            const variant: SlotVariant = slot.slot === focusSlotId ? "focus" : "standard";
            return (
              <SlotCardEnter key={item.key} index={index}>
                <SlotCard key={`${viewedDate}:${item.key}`} slot={slot} variant={variant}
                  focusLabel={variant === "focus" ? focusLabel : undefined}
                  canSwap={isMealSlot(slot.slot) || getMealOptions(resolved.dayType, slot.slot).length > 1}
                  onToggleEaten={() => toggleFromCard(slot.slot)} onOpenSwap={() => openCardPanel(() => setSwapSlot(slot.slot))}
                  onTimeChange={(time) => editMeal(slot.slot, slot.meal?.id ?? null, { time })} foods={store.foods}
                  onSaveComponents={(c) => saveSlotEdit(slot.slot, c)}
                  onClear={() => void changeMeal(slot.slot, "clear")} onDelete={() => void changeMeal(slot.slot, "delete")}
                  onPlanWithCoach={() => openCardPanel(() => { setPlanOpening((n) => n + 1); setPlanMode("plan"); setPlanSlot(slot.slot); })}
                  onAteSomethingElse={() => openCardPanel(() => { setPlanOpening((n) => n + 1); setPlanMode("log"); setPlanSlot(slot.slot); })}
                  onLogWhatYouAte={() => openCardPanel(() => { setLogSlot(slot.slot); setLogOpen("food"); })}
                  sameAsYesterday={yesterday && yesterday.copy.length > 0 ? <SameAsYesterday {...yesterday} busy={relogs.pending}
                    onLog={() => void relogs.start(yesterday.copy, {
                      at: logAtFor(slot.slot), slot: slot.slot, durableKey: sameAsYesterdayKey(viewedDate, slot.slot),
                    })} /> : undefined}
                  attachment={cardAttachment(slot.slot)} dayTotals={dayTotals}
                  eatenFeedback={todayFeedback.phaseFor(`eaten:${slot.slot}`)}
                  mealFeedback={todayFeedback.phaseFor(`meal:${slot.slot}`)}
                  emptyReason={note.emptyReason} planMiss={note.planMiss} favorite={mealFavorites.favoriteFor(slot, viewedDate)} />
                <SlotCook live={live} date={viewedDate} slotId={slot.slot} mealId={slot.meal?.id} />
              </SlotCardEnter>
            );
          })}
        </section>

        {isToday && <InstallPrompt store={store} />}
        {nextMealSlot(store, viewedDate, resolved.dayType) && (
          <button type="button" onClick={() => void addMeal()} {...addMealCtrl}
            className={`tap shell flex min-h-11 w-full items-center justify-center text-body-md font-medium text-charcoal ${addMealCtrl.className}`}>
            + Add a meal
          </button>
        )}
        <DayCompleteControl date={viewedDate} today={todayIso} />
        <ActionFeedbackToast notice={todayFeedback.notice} onDismiss={todayFeedback.dismiss} />
        <RelogReceipts batches={relogs.batches} isRunning={relogs.isRunning}
          onUndo={(id) => void relogs.undo(id)} onRetry={(id) => void relogs.retry(id)} onDismiss={relogs.dismiss} />
        {isToday && <ShoppingTodayCard enabled={recipeAccess.enabled} today={todayIso} />}
        <ActivityMismatchPrompt />

        <AnimatePresence>
          {recipeEating && <RecipeEatenConfirm key={`${recipeEating.localDate}:${recipeEating.slotId}`}
            selection={recipeEating} date={recipeEating.localDate} slotId={recipeEating.slotId as SlotId}
            ruleMark={resolved.date === recipeEating.localDate ? slotById(recipeEating.slotId as SlotId)?.ruleMark : null}
            currentSelection={currentAccepted}
            onClose={() => setRecipeEating(null)} onLogged={() => { setRecipeEating(null); refresh(); }} />}
          {logOpen && !logSlot && <LogFoodSheet key={`log-${logOpen}`} mode={logOpen} mine={store.foods}
            slot={firstSlot} projection={logProjection} onAdd={logFood} at={logAtFor(firstSlot)}
            onSomethingElse={() => { setHandoffSlot(null); setLogOpen(null); setLabelOpen(true); }}
            onClose={() => { setLogOpen(null); setLogSlot(null); }} days={store.days} onRelog={relogs.start}
            relogPending={relogs.pending} {...captureOverlayProps(
              (mode) => { setHandoffSlot(null); setCaptureMode(mode); },
              () => { setHandoffSlot(null); setScanOpen(true); },
            )} />}
          {scanOpen && <BarcodeScanSheet key="scan"
            onResolved={(r, run) => { setScanOpen(false); setScanResult(r); setScanRun(run ?? null); }}
            onClose={() => { setScanOpen(false); setHandoffSlot(null); }} />}
          {scanReady && <ScanReadySheet key="scan-ready" onScan={() => { setScanReady(false); setScanOpen(true); }}
            onSearch={() => { setScanReady(false); openCardPanel(() => { setLogSlot(handoffSlot); setLogOpen("food"); }); setHandoffSlot(null); }}
            onClose={() => { setScanReady(false); setHandoffSlot(null); }} />}
          {scanResult && <ScanConfirmSheet key="scan-confirm" response={scanResult} run={scanRun ?? undefined}
            slot={captureSlot} eatenAt={logAtFor(captureSlot)} projection={logProjection}
            onLogged={(_entryId, saved) => { setScanResult(null); setScanRun(null); setHandoffSlot(null); refresh(); confirmLogged(saved); }}
            onClose={() => { setScanResult(null); setScanRun(null); setHandoffSlot(null); }} />}
          {captureMode && <CaptureSheet key={`capture-${captureMode}`} open initialMode={captureMode} projection={logProjection}
            slot={handoffSlot ?? (logAtFor(captureSlot) ? captureSlot : undefined)} at={logAtFor(captureSlot)}
            onOpenSearch={() => { const slot = handoffSlot; setCaptureMode(null); setHandoffSlot(null);
              openCardPanel(() => { setLogSlot(slot); setLogOpen("food"); }); }}
            onLogged={() => { setCaptureMode(null); setHandoffSlot(null); refresh(); confirmLogged(); }}
            onClose={() => { setCaptureMode(null); setHandoffSlot(null); }} />}
          {openE && <NoteSheet key={`entry-${openE.id}`} title={openE.name}
            subtitle={openE.items ? `Logged meal · ${openE.items.length} items` : `Logged · ${fmtQty(openE.qty)} × ${openE.portionLabel}`}
            note={openE.note ?? ""} entry={openE} onSave={async (n) => { await saveExtraNote(viewedDate, openE.id, n); refresh(); }}
            onSaved={(before, after) => {
              const account = currentAccountOrNull();
              if (!account) return;
              const session: NoteUndo = { account, date: viewedDate, id: openE.id, before, after };
              todayFeedback.notify({ tone: "success", message: "Note saved.", action: { label: "Undo", action: () => void undoNote(session) } });
            }}
            onRemove={() => unlogFood(openE.id)} removeLabel={isToday ? "Remove from today" : "Remove from this day"}
            onLogAgain={canLogAgain(openE) ? () => { void logEntryAgain(openE); } : undefined}
            correction={correctionFor(openE)} onClose={() => setOpenEntry(null)} />}
          {breakE && <Sheet key={`breakdown-${breakE.id}`} title={`${breakE.name} · nutrients`}
            subtitle={`${fmtQty(breakE.grams)} g · ${formatMacro(entryMacros(breakE).kcal)} kcal`} onClose={() => setBreakdownEntry(null)}>
            <div className="px-1"><NutrientBreakdown entry={breakE} /></div>
          </Sheet>}
          {labelOpen && <AddFoodSheet key="label" existing={store.foods} startCustom onAdd={logFromLabel} onClose={() => setLabelOpen(false)} />}
        </AnimatePresence>
      </main>
    </MotionConfig>
  );
}
