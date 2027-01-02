"use client";

import { OwnAgentStage } from "@/components/dash/AgentStage";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from "motion/react";
import { ChevronLeft } from "lucide-react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import HfLogo from "@/components/brand/HfLogo";
import { APP_NAME } from "@/lib/brand";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import { dbFood } from "@/lib/food-db";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import { todayIso } from "@/lib/settings/date";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY, readActiveProgram } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { SCHEDULE_KEY } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";

function sameActiveAccount(h: AccountHandle | null): h is AccountHandle {
  if (!h) return false;
  const now = currentAccountOrNull();
  return now !== null && now.userId === h.userId && now.epoch === h.epoch;
}

function hasExistingLocalTraining(h: AccountHandle | null): boolean {
  if (!h) return false;
  try {
    return readActiveProgram(h) !== null
      || Boolean(readAccountItem(h, "strength-program"))
      || Boolean(readAccountItem(h, SCHEDULE_KEY))
      || Boolean(readAccountItem(h, PROGRAM_DOC_KEY));
  } catch { return false; }
}
import { loadOnboardingSettings, ONBOARDING_SYNC_WARNING } from "@/lib/profile/onboarding-client";
import { buildCompletedSettings, missingProfileFields, normalizePreferenceFlags, ONBOARDING_COUNTRY_CHIP }
  from "@/lib/profile/onboarding-state";
import { CUISINE_TILE_LABELS, DISLIKE_FAMILIES, dislikeLabel, parseAllCuisinesText, parseDislikes, parsePractices, PRACTICE_IDS,
  PRACTICE_LABELS, settingsWithPrefsAnswers, type PracticeId } from "@/lib/profile/onboarding-prefs-parse";
import { CUISINES, CUISINES_MAX, type CuisineKey } from "@/lib/profile/cuisines";
import type { TasteDislike } from "@/lib/profile/taste";
import { energyProfileFrom, isProfileComplete } from "@/lib/profile/energy";
import { paceChoices, LB_PER_KG, type PaceChoices } from "@/lib/profile/pace";
import { validateRate } from "@/lib/profile/rate-goal";
import { safetyConditionEntries, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { starterFillShortRoles, starterFood, type StarterMark } from "@/lib/foods/starter";
import { starterReadiness } from "@/lib/foods/starter-availability";
import { starterFillOrder } from "@/lib/foods/starter-variety";
import { onboardingPlanPreview, type PlanPreviewMeal } from "@/lib/onboarding/plan-preview";
import { recommendedOnboardingProgram } from "@/lib/onboarding/training-preview";
import { factsFromSettings, hasKnownBodyFacts, initialBeatFor, manualFallbackSettings, mergeConfirmedFacts,
  mergeSettingsIntoFacts, prefillPlanAnswers } from "@/lib/onboarding/prefill";
import { RATE_NOT_ELIGIBLE_ERROR, saveOnboardingPlan } from "@/lib/onboarding/save-plan";
import type { FastPathFacts } from "@/lib/coach/onboarding-fast-path";
import type { Settings } from "@/lib/types";
import { persistTribeBestEffort, readStashedTribePreference, stashTribePreference, type TribeChoice }
  from "@/components/social/tribe-preference";
import { backTarget } from "./v2/beat-history";
import { activityFor, clock12, eligibilityFor, emptyPlanAnswers, isMinor, paceBeatNeeded, planCardNotes, safetyAnswersFrom,
  takesInsulin, trainingWeekdaysFor, type DayAnswer, type PlanAnswers, type PlanNote } from "./v2/plan-answers";
import { applyFactsToSettings, buildOnboardingStateFromFacts, factsToPartialSettings, type FactsLike, type PlanStateAnswers }
  from "./v2/facts-bridge";
import { clearOnboardingDraft, loadOnboardingDraft, onboardingTargetRequestId, onboardingTargetRequestKey, saveOnboardingDraft }
  from "./v2/draft-store";
import { mergeEligibility, serverHeldEligibility, useStoredEligibility } from "./v2/stored-eligibility";
import { usePreviewAccount } from "./v2/preview-account";
import { useOnboardingTelemetry } from "./v2/onboarding-telemetry";
import { effectiveBand, emptyFacts, FactQuestion, firstUnconfirmedField, GoalPillRow, PlaybackSentence, type FactAnswer, type Goal,
  type OnboardingFactKey } from "./facts";
import OnboardingDock, { CONTAINER_ENTER, CONTAINER_EXIT, type OnboardingDockMode } from "./dock/OnboardingDock";
import { useDockDictation } from "./dock/useDockDictation";
import WeekBeat from "./beats/WeekBeat";
import SafetyRound, { type SafetyRoundResult } from "./beats/SafetyRound";
import PaceBeat from "./beats/PaceBeat";
import YourDayBeat from "./beats/YourDayBeat";
import MinorStop from "./beats/MinorStop";
import PrefsBeat from "./beats/PrefsBeat";
import RewardPlateCard, { type RewardAnswerEdit, type RewardPlateFood, type RewardPlateTargets } from "./reward/RewardPlateCard";
import SproutGuide, { type OnboardingPose } from "@/components/Onboarding/SproutGuide";
import { OnboardingSignOutButton, OnboardingSignOutNotice, useOnboardingSignOut } from "./OnboardingSignOut";
import FallingFoodPile from "./FallingFoodPile";
import FoodsTopPickChips from "./FoodsTopPickChips";
import SavingStage from "./SavingStage";
import TribeSelector from "./TribeSelector";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { readTypedAnswer } from "./typed-answer";
import { useOnboardingFoodAccess } from "./useOnboardingFoodAccess";
import { useStarterStep } from "./useStarterStep";
import { useOnboardingPersistence } from "./useOnboardingPersistence";
import { foodShortName } from "./food-display-names";
import styles from "./ConversationalOnboarding.module.css";

export const ONBOARDING_SCOPE = { kind: "page", page: "onboarding" } as const;
export type OnboardingBeat =
  | "opener" | "facts" | "minor" | "week" | "safety" | "pace" | "day"
  | "practices" | "dislikes" | "cuisines" | "foods" | "reward";
export type ConversationalOnboardingSlots = {
  factsSentence?: ReactNode; allergyCard?: ReactNode; foodGame?: ReactNode; plateReward?: ReactNode;
};

type PlanNotice = { text: string; actionLabel: string; action: "foods" | "rules" | "facts" | "retry" };
type PlanBeat = (typeof PLAN_ORDER)[number];
const PLAN_ORDER = ["week", "safety", "pace", "day", "practices", "dislikes", "cuisines", "foods", "reward"] as const;
const PROGRESS_ORDER: readonly OnboardingBeat[] = ["opener", "facts", ...PLAN_ORDER];
const REQUIRED_FACT_KEYS = ["goal", "sex", "birthYear", "heightCm", "weightKg"] as const;
const NOTICES: Record<string, PlanNotice> = {
  rulesUnchecked: { text: `${APP_NAME} couldn't check your food rules yet, so it can't pick foods for you.`, actionLabel: "Check again", action: "retry" },
  foodsShort: { text: `${APP_NAME} couldn't fill every group from the foods your rules allow. Tap a few more you'd eat, or adjust your food rules.`, actionLabel: "Adjust food rules", action: "rules" },
  planFoodsShort: { text: "Pick the foods your rules allow in each group (two each, or every food a group has) before the plan can be saved.", actionLabel: "Choose more foods", action: "foods" },
  profileShort: { text: `A few answers are still missing, so ${APP_NAME} can't build your plan yet.`, actionLabel: "Finish your answers", action: "facts" },
};
const BEAT_META: Record<OnboardingBeat, { pose?: OnboardingPose; size?: number; line: string; dock?: OnboardingDockMode }> = {
  opener: { pose: "wave", size: 168, line: "Sprout is listening for your goal.", dock: "mic" }, facts: { pose: "thinking", line: "Sprout is checking what it heard.", dock: "mic" },
  minor: { pose: "content", size: 120, line: "Sprout is saying hello. Plans start at 18." }, week: { line: "Sprout is learning how your week moves." },
  safety: { pose: "content", line: "Sprout is checking what your plan must respect." }, pace: { line: "Sprout is setting a pace your plan can keep." },
  day: { line: "Sprout is lining up your meal times." }, practices: { line: "Sprout is noting the food rules you keep." },
  dislikes: { line: "Sprout is noting what to show you less." }, cuisines: { line: "Sprout is noting the flavors you like." },
  foods: { pose: "content", line: "Sprout is watching for what you love.", dock: "game" }, reward: { pose: "joyful", size: 140, line: "Sprout is showing the foods your plan is built from.", dock: "confirm" },
};
const practiceLabel = (id: string) => PRACTICE_LABELS[id as PracticeId] ?? id;
const dislikeTileLabel = (id: string) => dislikeLabel(id as TasteDislike);
const cuisineLabel = (id: string) => CUISINE_TILE_LABELS[id as CuisineKey] ?? id;
const PREFS_CFG = {
  practices: {
    question: "Any food rules you keep?", inputLabel: "Food rules", placeholder: "e.g. halal, no beef",
    helper: "Like halal, kosher, vegetarian, vegan, pescatarian, no pork or no beef. Your plan always follows them.",
    tiles: PRACTICE_IDS.map((id) => ({ id, label: PRACTICE_LABELS[id], ariaLabel: PRACTICE_LABELS[id] })), labelFor: practiceLabel,
    parse: (t: string) => { const r = parsePractices(t); return { ids: r.practices, none: r.none }; },
    // "No" adds nothing to the saved rules. "No restrictions" or "I eat everything" clears them.
    keepOnNone: (t: string) => !/\b(?:rules|restrictions|preferences?|none of these|everything|anything)\b/i.test(t),
    unreadNote: `${APP_NAME} didn’t catch that. Try words like vegetarian or no pork, or pick from the list.`,
  },
  dislikes: {
    question: "Any foods you’d rather skip?", inputLabel: "Foods to skip", placeholder: "e.g. mushrooms, olives",
    helper: `${APP_NAME} will show these less. They are not allergies, and they never rule a food out.`,
    tiles: DISLIKE_FAMILIES.map((f) => { const l = dislikeLabel(`f:${f}`); return { id: `f:${f}`, label: l, ariaLabel: `Less ${l}` }; }), labelFor: dislikeTileLabel,
    parse: (t: string) => { const r = parseDislikes(t); return { ids: r.dislikes, none: r.none }; },
    unreadNote: `${APP_NAME} didn’t catch a food there. Try a food name, like mushrooms, or pick from the list.`,
  },
  cuisines: {
    question: "Which cuisines do you love?", inputLabel: "Cuisines", placeholder: "e.g. Mexican, Thai, Italian",
    helper: `Pick up to ${CUISINES_MAX}. Food ideas will lean toward them; they never rule a food out.`,
    tiles: CUISINES.map((k) => ({ id: k, label: CUISINE_TILE_LABELS[k], ariaLabel: CUISINE_TILE_LABELS[k] })), labelFor: cuisineLabel,
    parse: (t: string) => { const r = parseAllCuisinesText(t); return { ids: r.cuisines, none: r.none }; },
    max: CUISINES_MAX, unreadNote: `${APP_NAME} didn’t catch a cuisine there. Try Mexican, Italian or Thai, or pick from the list.`,
  },
};
const TYPE_HINT: Partial<Record<OnboardingFactKey, string>> = {
  birthYear: "Or type your age", sex: "Or type it: female, male", heightCm: "Or type it: 5 10", weightKg: "Or type it: 170", goal: "Or type it: lose fat",
};
const RULES_UNVERIFIED = "Couldn’t verify your food rules. Try again.";
const HEALTH_ANSWERS_UNCHECKED = "Couldn’t check your saved health answers. Check your connection, then try again.";
const UNREAD_NOTE = `${APP_NAME} didn’t catch that. Try a number, like 34 or 5 10, or tap an answer.`;
const beatProgress = (b: OnboardingBeat) => Math.max(0, PROGRESS_ORDER.indexOf(b === "minor" ? "facts" : b)) / (PROGRESS_ORDER.length - 1);
const storedPace = (pace: PaceChoices | null, a: PlanAnswers) =>
  !pace || pace.kind === "none" || pace.kind === "held" || a.paceBp === null ? null : validateRate(pace.goal, a.paceBp) ? a.paceBp : null;
const allRequiredFactsConfirmed = (facts: FactsLike) => REQUIRED_FACT_KEYS.every((k) => effectiveBand(facts, k) === "high");
const confirmedFactsOnly = (facts: FactsLike) =>
  ({ ...Object.fromEntries((Object.keys(facts) as string[]).filter((k) => k !== "confidence" && effectiveBand(facts, k as OnboardingFactKey) === "high").map((k) => [k, facts[k as OnboardingFactKey]])), confidence: {} }) as FactsLike;
const flagsWithPractices = (cur: readonly string[], practices: readonly PracticeId[]) => {
  const kept = cur.filter((f) => !(PRACTICE_IDS as readonly string[]).includes(f));
  return [...kept, ...practices.filter((id) => !kept.includes(id))];
};
function paceFor(settings: Settings | null, answers: PlanAnswers, eligibility: TargetEligibility, today: string): PaceChoices | null {
  if (!settings) return null;
  const withActivity: Settings = { ...settings, activityLevel: activityFor(answers.week) };
  if (!isProfileComplete(withActivity)) return null;
  try {
    const { goalRateBpWeek: _r, ...profile } = energyProfileFrom(withActivity); void _r;
    return paceChoices({ profile, today: new Date(`${today}T12:00:00.000Z`), trainingDays: trainingWeekdaysFor(answers.week).length, eligibility });
  } catch { return null; }
}
function mergeTypedFacts(cur: FactsLike, found: FastPathFacts): FactsLike {
  const next: FactsLike = { ...cur, confidence: { ...cur.confidence } };
  for (const key of Object.keys(found) as OnboardingFactKey[]) {
    if ((key as string) === "confidence" || found[key] === undefined) continue;
    const inc = found.confidence[key] ?? 0;
    if (effectiveBand(cur, key) === "high" && inc < 0.85) continue;
    (next as Record<string, unknown>)[key] = found[key]; next.confidence[key] = inc;
  }
  return next;
}
const Placeholder = ({ label }: { label: string }) => <p role="status" className="text-center text-caption text-muted">{label}</p>;
function BeatLayer({ reduce, arrived, step, onArrive, children }: { reduce: boolean; arrived: boolean; step: string | null; onArrive?: () => void; children: ReactNode }) {
  const present = useIsPresent();
  const self = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (!present && self.current?.contains(document.activeElement)) (document.activeElement as HTMLElement)?.blur(); }, [present]);
  useEffect(() => {
    const layer = self.current;
    if (!arrived || !layer) return;
    onArrive?.();
    if (document.activeElement && document.activeElement !== document.body && document.activeElement !== layer) return;
    const target = layer.querySelector<HTMLElement>("h1, h2, h3, legend") ?? layer;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The next fact question replaces the last one in the same layer. Focus lost with the old one moves on.
  const asked = useRef(step);
  useEffect(() => {
    if (asked.current === step) return;
    asked.current = step;
    const target = document.activeElement === document.body
      ? self.current?.querySelector<HTMLElement>("h2, [data-testid=facts-recap] ~ button") : null;
    if (!target) return;
    if (target.tagName === "H2") target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }, [step]);
  return <motion.div ref={self} inert={!present} aria-hidden={present ? undefined : true}
    className="flex w-full flex-col items-center gap-4 outline-none"
    initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.97, transition: CONTAINER_EXIT }}
    transition={reduce ? INSTANT : CONTAINER_ENTER}>{children}</motion.div>;
}

export default function ConversationalOnboarding({ slots = {}, seedSettings, onSkip, onComplete, onAllergyAnswer, onManualForm }: {
  slots?: ConversationalOnboardingSlots; seedSettings?: Partial<Settings>; onSkip?: () => void; onComplete?: () => void;
  onAllergyAnswer?: (key: string) => void; onManualForm?: (initialSettings: Settings | undefined) => void;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const router = useRouter();
  const { reset: resetPersistence, persistCompleted, retryConstraints, persistSkip, drainAndMirror,
    tryLockLeave, unlockLeave, markSkipTried, hasTriedSkip } = useOnboardingPersistence();
  const [beat, setBeat] = useState<OnboardingBeat>("opener"); const [facts, setFacts] = useState<FactsLike>(emptyFacts());
  const [editingField, setEditingField] = useState<OnboardingFactKey | null>(null); const [base, setBase] = useState<Settings | null>(null);
  const [plan, setPlan] = useState<PlanAnswers>(emptyPlanAnswers()); const [returnToReward, setReturnToReward] = useState(false);
  const [serverHeld, setServerHeld] = useState(false); const [checkingRules, setCheckingRules] = useState(false);
  const [showNumbers, setShowNumbers] = useState(false); const [leaveError, setLeaveError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false); const [confirmSkipAt, setConfirmSkipAt] = useState<OnboardingBeat | null>(null);
  const [beatMoved, setBeatMoved] = useState(false); const [history, setHistory] = useState<OnboardingBeat[]>([]);
  const [ruleWriting, setRuleWriting] = useState(false); const [planNotice, setPlanNotice] = useState<PlanNotice | null>(null);
  const [saving, setSavingState] = useState<{ title: string; step: string } | null>(null);
  const [typed, setTyped] = useState(""); const [composerNote, setComposerNote] = useState<string | null>(null);
  const [shownFoodIds, setShownFoodIds] = useState<readonly string[]>([]); const [userPicks, setUserPicks] = useState<readonly string[]>([]);
  const [tappedOff, setTappedOff] = useState<ReadonlySet<string>>(() => new Set()); const [extractCalls, setExtractCalls] = useState(0);
  const [confirmingFoods, setConfirmingFoods] = useState(false); const [reading, setReading] = useState(false);
  const [installTraining, setInstallTraining] = useState(true);
  const [trainingEquipment, setTrainingEquipment] = useState<Equipment>("dumbbells");
  const [nutritionSaved, setNutritionSaved] = useState(false);
  const [pendingTrainingDoc, setPendingTrainingDoc] = useState<ProgramDoc | null>(null);
  const [safetyNote, setSafetyNote] = useState<string | null>(null); const [tribe, setTribe] = useState<TribeChoice | null>(null);
  const [draftChecked, setDraftChecked] = useState(false); const scroller = useRef<HTMLDivElement | null>(null);
  const shownBeat = useRef<OnboardingBeat>(beat); const recheckFoods = useRef(false); const rulesTouched = useRef(false);
  const seedRef = useRef(seedSettings);
  useEffect(() => { seedRef.current = seedSettings; }, [seedSettings]);
  useEffect(() => { shownBeat.current = beat; }, [beat]);
  const signOut = useOnboardingSignOut(saving !== null);
  const meta = BEAT_META[beat];
  const dictation = useDockDictation({
    readBox: () => typed, writeBox: (t) => { setTyped(t); setComposerNote(null); }, active: meta.dock === "mic", session: beat,
  });

  // Depend only on stable resetPersistence so completion state updates never re-subscribe onAccountReady.
  const resetSession = useCallback((clearCalls: boolean) => {
    setBase(null); setFacts(emptyFacts()); setBeat("opener"); setPlan(emptyPlanAnswers());
    setReturnToReward(false); setServerHeld(false); setEditingField(null); setDraftChecked(false);
    setShownFoodIds([]); setUserPicks([]); setTappedOff(new Set()); setTyped(""); setComposerNote(null);
    setInstallTraining(true); setTrainingEquipment("dumbbells"); setNutritionSaved(false); setPendingTrainingDoc(null);
    if (clearCalls) setExtractCalls(0);
    setTribe(null); resetPersistence();
  }, [resetPersistence]);
  const advance = useCallback((next: OnboardingBeat) => {
    setPlanNotice(null); setLeaveError(null); setSaveFailed(false); setBeatMoved(true);
    const from = shownBeat.current;
    if (next !== from) setHistory((shown) => [...shown, from]);
    if (next === "reward") { setReturnToReward(false); recheckFoods.current = false; }
    setBeat(next);
  }, []);
  const markRulesTouched = useCallback(() => { rulesTouched.current = true; }, []);
  const scrollToTop = useCallback(() => { scroller.current?.scrollTo?.({ top: 0 }); }, []);
  const goBack = () => {
    const back = backTarget(history, beat, PROGRESS_ORDER, ["minor"]);
    if (!back) return;
    setHistory(back.rest); if (back.target === "reward") setReturnToReward(false);
    setPlanNotice(null); setLeaveError(null); setSaveFailed(false); setConfirmSkipAt(null); setBeatMoved(true); setBeat(back.target);
  };

  useEffect(() => {
    let live = true; let handledEpoch = -1;
    const offReady = onAccountReady((h) => {
      if (h.epoch === handledEpoch) return;
      handledEpoch = h.epoch; resetSession(false);
      void (async () => {
        let s: Settings;
        try { s = await loadOnboardingSettings(); } catch { return; }
        if (!live || h.epoch !== handledEpoch) return;
        setBase(s); setTribe(readStashedTribePreference());
        const known = factsFromSettings(s);
        let nextFacts = known;
        let nextBeat: "opener" | "facts" = initialBeatFor(null, known);
        try {
          const draft = await loadOnboardingDraft();
          if (!live || h.epoch !== handledEpoch) return;
          if (draft) {
            nextFacts = mergeSettingsIntoFacts(known, draft.settings);
            nextBeat = initialBeatFor(draft.beat, nextFacts);
            if (typeof draft.callsUsed === "number" && draft.callsUsed > 0) setExtractCalls(draft.callsUsed);
          }
        } finally {
          if (live && h.epoch === handledEpoch) {
            const carried = seedRef.current;
            if (carried) {
              nextFacts = mergeSettingsIntoFacts(nextFacts, carried);
              if (carried.dietPrefs?.flags) {
                const seededPractices = carried.dietPrefs.flags.filter((f): f is PracticeId => (PRACTICE_IDS as readonly string[]).includes(f));
                setPlan((cur) => (cur.practices === null ? { ...cur, practices: seededPractices } : cur));
              }
              nextBeat = initialBeatFor(nextBeat === "facts" ? "facts" : null, nextFacts);
            }
            if (Object.keys(nextFacts.confidence).length > 0) setFacts((cur) => mergeConfirmedFacts(nextFacts, cur));
            if (nextBeat !== "opener") setBeat((cur) => (cur === "opener" ? nextBeat : cur));
            setDraftChecked(true);
          }
        }
      })();
    });
    const offGone = onAccountGone(() => { if (live) { handledEpoch = -1; resetSession(true); } });
    return () => { live = false; offReady(); offGone(); };
  }, [resetSession]);
  useEffect(() => {
    if (!base || !draftChecked) return;
    void saveOnboardingDraft({ beat, settings: factsToPartialSettings(confirmedFactsOnly(facts)), ...(extractCalls > 0 ? { callsUsed: extractCalls } : {}) });
  }, [base, draftChecked, beat, facts, extractCalls]);

  // What the member writes in the chat adds to the saved rules. The food rules step can take one off.
  const rules = useMemo(() => normalizePreferenceFlags([...(base?.dietPrefs?.flags ?? []), ...(facts.dietFlags ?? [])]), [facts, base]);
  const ruleFacts = useMemo<FactsLike>(() => plan.practices ? { ...facts, dietFlags: flagsWithPractices(rules, plan.practices) }
    : facts.dietFlags ? { ...facts, dietFlags: rules } : facts, [facts, plan.practices, rules]);
  const settings = useMemo(() => base ? settingsWithPrefsAnswers(
    { ...applyFactsToSettings(base, ruleFacts), heightUnit: "ft_in" as const, weightUnit: "lb" as const },
    { cuisines: plan.cuisines ?? null, dislikes: plan.dislikes ?? null },
  ) : null, [base, ruleFacts, plan]);
  const prefill = useMemo(() => prefillPlanAnswers(base, ruleFacts), [base, ruleFacts]);
  const today = todayIso();
  const storedState = useStoredEligibility(!!base, serverHeld ? 1 : 0);
  const notedEligibility = useMemo(() => mergeEligibility(eligibilityFor(plan), storedState.eligibility), [plan, storedState.eligibility]);
  const baseEligibility = useMemo(() => serverHeldEligibility(notedEligibility, serverHeld), [notedEligibility, serverHeld]);
  const minor = isMinor(facts.birthYear, today) || baseEligibility.minor;
  const pace = useMemo(() => paceFor(settings, plan, baseEligibility, today), [settings, plan, baseEligibility, today]);
  const planState = useMemo<PlanStateAnswers>(() => ({
    goalRateBpWeek: storedPace(pace, plan), activityLevel: activityFor(plan.week), trainingWeekdays: trainingWeekdaysFor(plan.week),
    mealsPerDay: plan.day?.mealsPerDay ?? null, firstMealTime: plan.day?.firstMealTime ?? null,
    ...(plan.day ? { countryCode: plan.day.inUs ? ONBOARDING_COUNTRY_CHIP : null } : {}),
  }), [pace, plan]);
  const onboardingState = useMemo(() => (settings ? buildOnboardingStateFromFacts(settings, ruleFacts, planState) : null), [settings, ruleFacts, planState]);
  const safetyAnswers = useMemo(() => safetyAnswersFrom(plan.safety), [plan.safety]);
  const foodAccess = useOnboardingFoodAccess(onboardingState);
  const pendingConditions = useMemo(() => safetyConditionEntries(safetyAnswers), [safetyAnswers]);
  const starter = useStarterStep(onboardingState, foodAccess.status === "legacy" || foodAccess.status === "pilot", { preselectDefaults: false, pendingConditions });
  const selectedStarterIds = Object.entries(starter.marks).filter(([, m]) => m === "eats").map(([id]) => id);
  const incompleteForPlan = !onboardingState || missingProfileFields(onboardingState, baseEligibility).length > 0;
  const derived = useMemo(() => {
    if (incompleteForPlan || !settings || !onboardingState) return { completed: null as Settings | null, failed: false };
    try { return { completed: buildCompletedSettings(settings, onboardingState, new Date(), baseEligibility), failed: false }; }
    catch { return { completed: null as Settings | null, failed: true }; }
  }, [incompleteForPlan, settings, onboardingState, baseEligibility]);
  const plannedCount = derived.completed ? mealCountFor(derived.completed) : 0;
  const planned = foodAccess.status === "legacy" ? plannedCount : 0;
  const readiness = starter.choices ? starterReadiness(starter.marks, starter.choices, planned) : null;
  const starterFree = readiness?.starterFree === true;
  const foodsReady = readiness?.ready === true;
  const previewAccount = usePreviewAccount(beat === "reward");
  const planReady = previewAccount !== null && !!derived.completed && !derived.failed && (foodAccess.status === "pilot" || foodAccess.status === "legacy") && foodsReady;

  const targets = useMemo<RewardPlateTargets | null>(() => {
    if (!derived.completed || (beat === "reward" && previewAccount === null)) return null;
    const p = derived.completed.activeTargetProfile;
    return p ? { training: p.training, rest: p.rest } : null;
  }, [derived.completed, beat, previewAccount]);
  const lovedFoods = useMemo<RewardPlateFood[]>(() => {
    if (!starter.choices) return [];
    const loved = starter.choices.filter((i) => starter.marks[i.id] === "eats");
    const byId = new Map(loved.map((i) => [i.id, i]));
    return [...userPicks.map((id) => byId.get(id)).filter((i): i is NonNullable<typeof i> => !!i), ...loved.filter((i) => !userPicks.includes(i.id))]
      .slice(0, 6).map((i) => ({ id: i.id, name: foodShortName(i.id, dbFood(i.id)?.name ?? i.id), role: i.role as RewardPlateFood["role"] }));
  }, [starter.choices, starter.marks, userPicks]);
  const previewMeals = useMemo<PlanPreviewMeal[]>(() => {
    if (beat !== "reward" || !previewAccount || !derived.completed || !starter.choices) return [];
    try { return onboardingPlanPreview(derived.completed, starter.choices.filter((i) => starter.marks[i.id] === "eats").map((i) => starterFood(i.id, "eats")), todayIso(), previewAccount).meals.slice(0, 3); }
    catch { return []; }
  }, [beat, previewAccount, derived.completed, starter.choices, starter.marks]);
  const recommendedProgram = useMemo(() => {
    if (beat !== "reward" || !derived.completed) return null;
    if (hasExistingLocalTraining(currentAccountOrNull())) return null;
    return recommendedOnboardingProgram({
      goal: facts.goal,
      trainingWeekdays: trainingWeekdaysFor(plan.week),
      noWorkouts: plan.week?.noWorkouts ?? false,
      equipment: trainingEquipment,
      eligibility: baseEligibility,
      minor,
      today,
    });
  }, [beat, derived.completed, facts.goal, plan.week, trainingEquipment, baseEligibility, minor, today]);
  const dayDefaults = useMemo(() => {
    const fallback = { derivedCount: 3, mealCount: 3, firstMealTime: "08:00" };
    if (!derived.completed || !settings || !onboardingState) return fallback;
    try {
      const auto = buildCompletedSettings(settings, { ...onboardingState, mealsPerDay: null, firstMealTime: null }, new Date(), baseEligibility);
      return { derivedCount: mealCountFor(auto), mealCount: mealCountFor(derived.completed), firstMealTime: resolveSlotTimes("rest", derived.completed)[0]?.time ?? "08:00" };
    } catch { return fallback; }
  }, [derived.completed, settings, onboardingState, baseEligibility]);
  const planNotes = useMemo<PlanNote[]>(() => {
    const notes = planCardNotes({ goal: facts.goal, answers: plan, pace, eligibility: notedEligibility, mealCount: dayDefaults.mealCount, firstMealTime: dayDefaults.firstMealTime });
    return serverHeld ? [...notes.filter((n) => n.id !== "held"), { id: "held", text: "Your saved health answers keep calories about where you burn." }] : notes;
  }, [facts.goal, plan, pace, notedEligibility, dayDefaults, serverHeld]);
  const answerEdits = useMemo<RewardAnswerEdit[]>(() => {
    const list = (ids: readonly string[], label: (id: string) => string) => (ids.length === 0 ? "None" : ids.map(label).join(", "));
    const chosenPace = plan.paceBp !== null && pace?.kind === "choices" ? pace.choices.find((c) => c.bp === plan.paceBp) : null;
    return [
      ...(chosenPace ? [{ beat: "pace" as const, label: "Pace", value: chosenPace.label }] : []),
      ...(plan.day ? [{ beat: "day" as const, label: "Your day", value: `${plan.day.mealsPerDay ?? dayDefaults.mealCount} meals, first at ${clock12(plan.day.firstMealTime ?? dayDefaults.firstMealTime)}` }] : []),
      ...(plan.practices ? [{ beat: "practices" as const, label: "Food rules", value: list(plan.practices, practiceLabel) }] : []),
      ...(plan.dislikes ? [{ beat: "dislikes" as const, label: "Foods to skip", value: list(plan.dislikes, dislikeTileLabel) }] : []),
      ...(plan.cuisines ? [{ beat: "cuisines" as const, label: "Cuisines", value: list(plan.cuisines, cuisineLabel) }] : []),
      ...(lovedFoods.length > 0 ? [{ beat: "foods" as const, label: "Foods you like", value: list(lovedFoods.map((f) => f.name), (n) => n) }] : []),
    ];
  }, [plan, pace, dayDefaults, lovedFoods]);

  const markFood = (id: string, mark: StarterMark) => {
    starter.mark(id, mark);
    setTappedOff((cur) => { const n = new Set(cur); if (mark === "eats") n.delete(id); else n.add(id); return n; });
    setUserPicks((cur) => (mark === "eats" ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((p) => p !== id)));
  };
  const settled = (next: PlanBeat, answers: PlanAnswers, stored: TargetEligibility | null) => {
    if (next === "pace") {
      const nextPace = paceFor(settings, answers, serverHeldEligibility(mergeEligibility(eligibilityFor(answers), stored), serverHeld), today);
      return !paceBeatNeeded(nextPace) || storedPace(nextPace, answers) !== null;
    }
    if (next === "foods") return returnToReward && foodsReady && !recheckFoods.current;
    return next === "reward" ? false : (answers[next] ?? null) !== null;
  };
  const forward = (from: "facts" | PlanBeat, answers: PlanAnswers, stored: TargetEligibility | null) => {
    setSafetyNote(null);
    if (!allRequiredFactsConfirmed(facts)) { advance("facts"); return; }
    if (minor || stored?.minor) { advance("minor"); return; }
    const next = PLAN_ORDER.slice(from === "facts" ? 0 : PLAN_ORDER.indexOf(from) + 1).find((c) => !settled(c, answers, stored)) ?? "reward";
    if (next === "reward") setReturnToReward(false);
    advance(next);
  };
  async function walk(from: "facts" | PlanBeat, answers: PlanAnswers = plan, freshStored?: TargetEligibility) {
    if (freshStored) { forward(from, answers, freshStored); return; }
    if (storedState.status === "ready" || !(answers.week !== null && answers.safety !== null)) { forward(from, answers, storedState.eligibility); return; }
    setCheckingRules(true);
    let stored: TargetEligibility | null;
    try { stored = await storedState.refresh(); } finally { setCheckingRules(false); }
    if (!stored) { setLeaveError(HEALTH_ANSWERS_UNCHECKED); return; }
    setLeaveError(null); forward(from, answers, stored);
  }
  const answerPlan = (from: PlanBeat, patch: Partial<PlanAnswers>, freshStored?: TargetEligibility) => {
    const next = { ...plan, ...patch }; setPlan(next); void walk(from, next, freshStored);
  };
  // Preserve unanswered preferences, including any already-saved food rules.
  const skipPrefsToFoods = (day: DayAnswer) => answerPlan("cuisines", {day});
  const changeFromPlan = (target: NonNullable<PlanNote["change"]> | RewardAnswerEdit["beat"]) => {
    setReturnToReward(true);
    if (target === "practices" || target === "safety") recheckFoods.current = true;
    if (target === "week" || target === "safety") setPlan((cur) => ({ ...cur, paceBp: null }));
    advance(target);
  };
  const askingField: OnboardingFactKey | null = beat === "facts" ? (editingField ?? firstUnconfirmedField(facts)) : null;
  const telemetry = useOnboardingTelemetry(beat, askingField);

  async function submitTyped(text: string) {
    if (reading || dictation.locked) return;
    const from = beat; setReading(true);
    try {
      const answer = await readTypedAnswer(text, from === "facts" ? askingField : null, { callsUsed: extractCalls });
      setExtractCalls(answer.callsUsed);
      if (answer.status === "blocked" && answer.reason === "emergency") { setTyped(""); setComposerNote(MEDICINE_EMERGENCY_REPLY); return; }
      if (answer.status === "blocked") {
        setTyped(""); setComposerNote(null); setSafetyNote("That sounds like a health or allergy detail. Tap what applies here, so every plan respects it.");
        advance("safety"); return;
      }
      if (answer.status === "unread") { setComposerNote(UNREAD_NOTE); return; }
      setFacts((cur) => mergeTypedFacts(cur, answer.facts)); setTyped(""); setComposerNote(null); setEditingField(null);
      if (from === "opener") advance("facts");
    } catch { setComposerNote(UNREAD_NOTE); } finally { setReading(false); }
  }
  async function safetyDone(result: SafetyRoundResult) {
    if (checkingRules) return;
    const { rulesEdited: editedHere, ...round } = result;
    for (const pick of round.picks.length > 0 ? round.picks : ["none"]) onAllergyAnswer?.(pick);
    let freshStored: TargetEligibility | undefined;
    if (editedHere || rulesTouched.current) {
      setCheckingRules(true);
      try {
        if (!await starter.reread(safetyConditionEntries(safetyAnswersFrom(round)))) { setLeaveError(RULES_UNVERIFIED); return; }
        const stored = await storedState.refresh();
        if (!stored) { setLeaveError(HEALTH_ANSWERS_UNCHECKED); return; }
        freshStored = stored;
      } finally { setCheckingRules(false); }
    }
    rulesTouched.current = false; setLeaveError(null);
    answerPlan("safety", { safety: round, paceBp: plan.safety === null ? plan.paceBp : null }, freshStored);
  }
  function pickForMe() {
    if ((foodAccess.status !== "pilot" && foodAccess.status !== "legacy") || !starter.choices) { setPlanNotice(NOTICES.rulesUnchecked); return; }
    const added = starterFillShortRoles(starter.choices, starter.marks, foodAccess.status === "legacy" ? { protein: Math.max(2, plannedCount) } : {}, tappedOff, starterFillOrder);
    for (const id of added) starter.mark(id, "eats");
    const filled: Record<string, StarterMark> = { ...starter.marks }; for (const id of added) filled[id] = "eats";
    if (starterReadiness(filled, starter.choices, planned).ready) advance("reward"); else setPlanNotice(NOTICES.foodsShort);
  }
  const leaveOnboarding = useCallback(async () => {
    if (!tryLockLeave()) return;
    markSkipTried(); setConfirmSkipAt(null); setLeaveError(null); setSaveFailed(false); setSavingState({ title: "Saving…", step: "Taking you to Today." });
    try {
      await persistSkip(base ?? await loadOnboardingSettings());
      if (!await drainAndMirror()) throw new Error(ONBOARDING_SYNC_WARNING);
      await clearOnboardingDraft(); await telemetry.finish(); router.replace("/");
    } catch { setLeaveError(ONBOARDING_SYNC_WARNING); unlockLeave(); setSavingState(null); }
  }, [router, base, telemetry, tryLockLeave, unlockLeave, markSkipTried, persistSkip, drainAndMirror]);

  const savePlanAndFinish = useCallback(async () => {
    if (!tryLockLeave()) return;
    setConfirmSkipAt(null);
    const accountAtStart = currentAccountOrNull();
    if (!settings || !onboardingState) { setLeaveError(ONBOARDING_SYNC_WARNING); setSaveFailed(true); unlockLeave(); return; }
    if (!nutritionSaved) {
      let stored = storedState.eligibility;
      if (storedState.status !== "ready") {
        stored = await storedState.refresh();
        if (accountAtStart && !sameActiveAccount(accountAtStart)) { unlockLeave(); setSavingState(null); return; }
        if (!stored) { unlockLeave(); setLeaveError(HEALTH_ANSWERS_UNCHECKED); setSaveFailed(true); return; }
      }
      setSavingState({ title: "Building your plan…", step: "Saving your profile, targets and foods." }); setLeaveError(null);
      const writesFoods = foodAccess.status === "legacy" || foodAccess.status === "pilot";
      const requestKey = onboardingTargetRequestKey(onboardingState, safetyAnswers);
      const result = await saveOnboardingPlan({
        settings, onboardingState, safety: safetyAnswers, targetRequestId: await onboardingTargetRequestId(requestKey),
        storedEligibility: serverHeldEligibility(mergeEligibility(stored), serverHeld),
        starter: writesFoods ? { status: foodAccess.status as "legacy" | "pilot", marks: starter.marks, plannedCount } : null,
      }, {
        // Cuisines and foods to skip are no part of the target request, but a change to them still has to be saved.
        persistPlan: (s, st, now, deps, safety, reqId, held, opts) => persistCompleted(
          JSON.stringify([requestKey, settings.cuisines, settings.dietPrefs]), s, st, now, deps, safety, reqId, held,
          { ...opts, loadedDiet: base?.dietPrefs ?? null }),
        retryConstraints,
      });
      if (accountAtStart && !sameActiveAccount(accountAtStart)) { unlockLeave(); setSavingState(null); return; }
      if (!result.ok) {
        if (result.code === "starter_rules") {
          setSaveFailed(false);
          try { await starter.reread(); advance("foods"); setLeaveError(result.error); } finally { unlockLeave(); setSavingState(null); }
          return;
        }
        unlockLeave(); setSavingState(null);
        if (result.code === "adult_only") { setLeaveError(null); advance("minor"); return; }
        setSaveFailed(true);
        setLeaveError(result.code === "rate_not_eligible" ? (setServerHeld(true), RATE_NOT_ELIGIBLE_ERROR) : result.error);
        return;
      }
      setNutritionSaved(true);
      if (tribe) void persistTribeBestEffort(tribe);
    }
    const programToInstall = pendingTrainingDoc ?? recommendedProgram;
    if (programToInstall && installTraining && accountAtStart && sameActiveAccount(accountAtStart)) {
      setSavingState({ title: "Building your plan…", step: "Adding your training week to Train." });
      setLeaveError(null);
      try {
        // Recheck latest eligibility before writing a training plan in case another device added a health hold.
        const freshEligibility = await storedState.refresh();
        if (!sameActiveAccount(accountAtStart)) { unlockLeave(); setSavingState(null); return; }
        const freshHolds = freshEligibility ? mergeEligibility(freshEligibility).holds : null;
        if (freshHolds && freshHolds.length === 0 && !minor && !serverHeld) {
          const { installOnboardingTraining } = await import("@/lib/onboarding/install-training");
          const installed = await installOnboardingTraining(accountAtStart, programToInstall);
          if (!sameActiveAccount(accountAtStart)) { unlockLeave(); setSavingState(null); return; }
          if (installed.state === "partial") {
            setPendingTrainingDoc(installed.doc);
            setSaveFailed(true);
            setLeaveError(installed.message);
            unlockLeave(); setSavingState(null);
            return;
          }
          setPendingTrainingDoc(null);
        }
      } catch { /* Nutrition plan is already saved; training can be added anytime in Train. */ }
    }
    if (accountAtStart && !sameActiveAccount(accountAtStart)) { unlockLeave(); setSavingState(null); return; }
    setSavingState({ title: "Building your plan…", step: "Opening Today." });
    await clearOnboardingDraft(); await telemetry.finish(); router.replace("/");
  }, [router, base, settings, onboardingState, safetyAnswers, foodAccess.status, plannedCount, nutritionSaved, pendingTrainingDoc,
    storedState, serverHeld, minor, telemetry, starter, tribe, recommendedProgram, installTraining, tryLockLeave, unlockLeave, persistCompleted, retryConstraints, advance]);

  const confirmSkip = confirmSkipAt !== null && confirmSkipAt === beat;
  const handleSkip = () => {
    if (beat !== "opener" && !hasTriedSkip() && !confirmSkip) { setConfirmSkipAt(beat); return; }
    setConfirmSkipAt(null); (onSkip ?? (() => void leaveOnboarding()))();
  };
  const handleComplete = onComplete ?? (() => {
    if (planReady) { setPlanNotice(null); void savePlanAndFinish(); return; }
    setPlanNotice(incompleteForPlan || derived.failed ? NOTICES.profileShort : NOTICES.planFoodsShort);
  });
  async function confirmFoodsAndAdvance() {
    if (confirmingFoods) return;
    setConfirmingFoods(true);
    try {
      const fresh = await starter.reread();
      if (!fresh) { setLeaveError(RULES_UNVERIFIED); return; }
      if (!starterReadiness(starter.marks, fresh, planned).ready) { setLeaveError("A rule just changed what's safe to eat — choose again below."); return; }
      advance("reward");
    } finally { setConfirmingFoods(false); }
  }

  const dockMode: OnboardingDockMode | null = beat === "reward" && previewAccount === null ? null
    : beat === "foods" && foodsReady ? "confirm" : beat === "facts" && askingField && !dictation.available ? null : meta.dock ?? null;
  const canGoBack = beat !== "opener" && beat !== "minor" && saving === null && backTarget(history, beat, PROGRESS_ORDER, ["minor"]) !== null;
  const backHeld = checkingRules || confirmingFoods || reading || ruleWriting || dictation.locked || dictation.hearing;
  const composerLine = composerNote ?? dictation.line ?? (beat === "opener" && typed.trim() === "" ? "Like: lose fat, 34, 5 10, 170 lb" : null);

  function renderFoods() {
    if (foodAccess.status === "pilot" || foodAccess.status === "legacy") {
      if (!starter.choices) return !starter.error ? <Placeholder label="Checking your food rules…" /> : (
        <div className="flex flex-col items-center gap-3" data-testid="foods-rules-unavailable">
          <Placeholder label={starter.error} />
          {!starter.error.startsWith("Review your food rules") && <Button variant="tertiary" size="md" onClick={starter.retry}>Try again</Button>}
        </div>
      );
      return foodAccess.status === "pilot" ? <FoodsTopPickChips choices={starter.choices} marks={starter.marks} onMark={markFood} />
        : <FallingFoodPile choices={starter.choices} marks={starter.marks} onMark={markFood} plannedMeals={planned}
            shownIds={shownFoodIds} onShown={(id) => setShownFoodIds((cur) => (cur.includes(id) ? cur : [...cur, id]))} />;
    }
    if (foodAccess.status === "unavailable") return <Notice tone="attention" className="w-full" title="Couldn’t check your food rules. Check your connection, then try again."
      action={{ label: "Retry", onClick: () => { foodAccess.retry(); starter.retry(); } }} />;
    return <Placeholder label={foodAccess.status === "review" ? "Review your food rules in Foods › Avoids before choosing suggestions." : "Checking your food rules…"} />;
  }
  function renderStream() {
    if (beat === "opener") {
      const picker = <GoalPillRow value={facts.goal} onSelect={(k: Goal) => { setFacts((c) => ({ ...c, goal: k, confidence: { ...c.confidence, goal: 1 } })); advance("facts"); }} />;
      if (!hasKnownBodyFacts(facts)) return picker;
      return <div className="flex w-full flex-col gap-4">
        <div className="flex flex-col gap-1">
          <PlaybackSentence facts={facts} activeField={null} onEdit={(k) => { setEditingField(k); setComposerNote(null); advance("facts"); }} />
          <p className="m-0 text-caption text-graphite">Already on your profile — tap any to change.</p>
        </div>
        {picker}
      </div>;
    }
    if (beat === "facts") return slots.factsSentence ?? <div className="flex w-full flex-col gap-5">
      <PlaybackSentence facts={facts} activeField={askingField} onEdit={(k) => { setEditingField(k); setComposerNote(null); }} />
      {askingField ? <FactQuestion key={askingField} field={askingField} facts={facts} onAnswer={(a: FactAnswer) => {
          setFacts((c) => ({ ...c, [a.key]: a.value, confidence: { ...c.confidence, [a.key]: 1 } })); setEditingField(null); setComposerNote(null);
        }} /> : <Button variant="primary" size="lg" block onClick={() => { if (allRequiredFactsConfirmed(facts)) void walk("facts"); }}>That&rsquo;s me</Button>}
    </div>;
    if (beat === "minor") return <MinorStop busy={!!saving} onBrowse={() => void leaveOnboarding()} onChangeAge={() => { setEditingField("birthYear"); advance("facts"); }} />;
    if (beat === "week") return <WeekBeat guided initial={plan.week ?? prefill.week} onDone={(week) => answerPlan("week", { week, ...(returnToReward ? { paceBp: null } : {}) })} />;
    if (beat === "safety") return slots.allergyCard ?? <SafetyRound initial={plan.safety} note={safetyNote} busy={checkingRules}
      onDone={(r) => void safetyDone(r)} onEditorUsed={markRulesTouched} onWritingChange={setRuleWriting} />;
    if (beat === "pace") {
      if (storedState.status !== "ready") return storedState.status === "failed"
        ? <Button variant="primary" size="lg" block onClick={() => void walk("safety")}>Try again</Button> : <Placeholder label="Checking your saved health answers…" />;
      if (pace && !paceBeatNeeded(pace)) return <div className="flex w-full flex-col gap-3">
        <p className="m-0 text-body text-charcoal">Your saved health answers keep calories about where you burn.</p>
        <Button variant="primary" size="lg" block onClick={() => void walk("pace")}>Next</Button>
      </div>;
      if (!pace || (pace.kind !== "choices" && pace.kind !== "minimum") || !facts.goal || facts.weightKg === undefined || facts.heightCm === undefined) return <Placeholder label="Working out your pace…" />;
      return <PaceBeat pace={pace} goal={facts.goal} currentLb={facts.weightKg * LB_PER_KG} heightCm={facts.heightCm} today={today}
        requestedLb={facts.requestedPaceLbPerWeek} insulin={takesInsulin(plan.safety)} initialBp={plan.paceBp}
        initialGoalLb={plan.goalWeightLb ?? prefill.goalWeightLb}
        onDone={({ bp, goalWeightLb }) => answerPlan("pace", { paceBp: bp, goalWeightLb })} />;
    }
    if (beat === "day") return <YourDayBeat guided derivedCount={dayDefaults.derivedCount} initial={plan.day ?? prefill.day}
      onDone={(day) => answerPlan("day", { day })} onSkipToFoods={!returnToReward ? skipPrefsToFoods : undefined} />;
    if (beat === "practices" || beat === "dislikes" || beat === "cuisines") {
      const cfg = PREFS_CFG[beat];
      const initial = beat === "practices" ? (plan.practices ?? rules.filter((f): f is PracticeId => (PRACTICE_IDS as readonly string[]).includes(f)))
        : beat === "dislikes" ? (plan.dislikes ?? null) : (plan.cuisines ?? (base?.cuisines ?? []).filter((k): k is CuisineKey => (CUISINES as readonly string[]).includes(k)));
      return <PrefsBeat key={beat} onReviewSafety={() => { setReturnToReward(false); advance("safety"); }}
        question={cfg.question} helper={cfg.helper} inputLabel={cfg.inputLabel} placeholder={cfg.placeholder} tiles={cfg.tiles}
        labelFor={cfg.labelFor} parse={cfg.parse} initial={initial} max={"max" in cfg ? cfg.max : undefined}
        keepOnNone={"keepOnNone" in cfg ? cfg.keepOnNone : undefined} unreadNote={cfg.unreadNote} onDone={(ids) => answerPlan(beat, { [beat]: ids } as Partial<PlanAnswers>)} />;
    }
    if (beat === "foods") return slots.foodGame ?? renderFoods();
    return slots.plateReward ?? <div className="flex w-full flex-col gap-3">
      <RewardPlateCard targets={targets} lovedFoods={lovedFoods} meals={previewMeals} starterFree={starterFree}
        trainingProgram={recommendedProgram} installTraining={installTraining}
        onToggleTraining={(next) => { setInstallTraining(next); if (!next) { setPendingTrainingDoc(null); setLeaveError(null); setSaveFailed(false); } }}
        onChangeTrainingEquipment={(next) => { setTrainingEquipment(next); setPendingTrainingDoc(null); }}
        notes={planNotes} onChangeNote={changeFromPlan} edits={answerEdits} onEdit={changeFromPlan}
        showNumbers={showNumbers} onToggleNumbers={() => setShowNumbers((v) => !v)} />
      <Disclosure variant="row" size="sm" divider title="Personalize your guide & community" aside={tribe ? "Customized" : "Optional"} keepMounted={false}>
        <div className="flex flex-col gap-3">
          <OwnAgentStage line="This is your agent. Pick a face you like." />
          <TribeSelector value={tribe} disabled={saving !== null} onChange={(next) => { setTribe(next); stashTribePreference(next); }} />
        </div>
      </Disclosure>
    </div>;
  }

  const guidePose: OnboardingPose = dockMode === "mic" && dictation.hearing ? "listening"
    : dockMode === "mic" && (reading || dictation.mode === "busy") ? "thinking" : beat === "facts" ? (askingField ? "pointing" : "thinking") : (meta.pose ?? "pointing");

  return <div className={styles.shell} data-onboarding-v2="true" data-scope-kind={ONBOARDING_SCOPE.kind} data-scope-page={ONBOARDING_SCOPE.page}>
    <div className={styles.backdrop} data-reward={beat === "reward" || undefined} aria-hidden="true" />
    <header className={styles.top} data-testid="onboarding-top">
      <AnimatePresence initial={false} mode="popLayout">
        {canGoBack
          ? <motion.span key="back" className="flex" initial={reduce ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
              exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.94 }} transition={reduce ? INSTANT : SPRINGS.snappy}>
              <Button variant="ghost" shape="circle" size="md" aria-label="Back" className="size-11 shrink-0" disabled={backHeld} onClick={goBack}><ChevronLeft size={22} strokeWidth={1.8} aria-hidden="true" /></Button>
            </motion.span>
          : <motion.span key="logo" className="flex" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }}
              exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0 }} transition={reduce ? INSTANT : SPRINGS.snappy}><HfLogo variant="monogram" tone="auto" height={28} decorative /></motion.span>}
      </AnimatePresence>
      <span className={styles.track} aria-hidden="true"><span className={styles.fill} style={{ transform: `scaleX(${0.06 + 0.94 * beatProgress(beat)})` }} /></span>
      <OnboardingSignOutButton state={signOut} disabled={saving !== null} />
    </header>
    <OnboardingSignOutNotice notice={signOut.notice} className="relative z-[2] mx-auto w-full max-w-[390px] px-4 pb-1 text-center" />
    <motion.div ref={scroller} layoutScroll className={styles.scroller}>
      <div className={styles.stream}>
        {COMPANION_UI_ENABLED && <motion.div layout="position" transition={reduce ? INSTANT : CONTAINER_ENTER} className={styles.guide}>
          <SproutGuide pose={guidePose} line={guidePose === "listening" ? "Sprout is listening to you." : meta.line} size={meta.size ?? 96} />
        </motion.div>}
        <AnimatePresence mode="wait" initial={false}><BeatLayer key={beat} reduce={reduce} arrived={beatMoved} step={askingField} onArrive={scrollToTop}>{renderStream()}</BeatLayer></AnimatePresence>
      </div>
    </motion.div>
    {leaveError && <p role="alert" className="relative z-[1] px-4 text-center text-caption text-alert">{leaveError}</p>}
    {planNotice && <div role="status" data-testid="plan-notice" className="relative z-[1] flex flex-col items-center gap-2 px-4 text-center">
      <p className="m-0 text-caption text-graphite">{planNotice.text}</p>
      <Button variant="secondary" size="sm" className="min-h-11" onClick={() => {
        if (planNotice.action === "retry") { setPlanNotice(null); foodAccess.retry(); starter.retry(); return; }
        advance(planNotice.action === "foods" ? "foods" : planNotice.action === "rules" ? "safety" : "facts");
      }}>{planNotice.actionLabel}</Button>
    </div>}
    {composerLine && dockMode === "mic" && <p role={composerLine === MEDICINE_EMERGENCY_REPLY ? "alert" : "status"} data-testid="composer-line"
      className={`${styles.composerNote} m-0 text-caption ${composerLine === MEDICINE_EMERGENCY_REPLY ? "text-alert" : "text-graphite"}`}>{composerLine}</p>}
    {beat !== "minor" && <div className={styles.skipLink} data-last={dockMode ? undefined : "true"}>
      {confirmSkip
        ? <div role="group" aria-label="Skip setup" className="flex flex-col items-center gap-1">
            <p role="status" className="m-0 text-center text-caption text-graphite">Skip setup? Your answers won’t be saved.</p>
            <div className="flex gap-2">
              <Button variant="tertiary" size="sm" className="min-h-11" onClick={() => setConfirmSkipAt(null)}>Keep going</Button>
              <Button variant="ghost" size="sm" className="min-h-11" onClick={handleSkip}>Skip setup</Button>
            </div>
          </div>
        : <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="ghost" size="sm" className="min-h-11" onClick={handleSkip}>Skip for now</Button>
            {onManualForm && <Button variant="ghost" size="sm" className="min-h-11"
              onClick={() => {
                const confirmed = confirmedFactsOnly(facts);
                const hasAnswers = base !== null || Object.keys(confirmed).some((k) => k !== "confidence")
                  || rules.length > 0 || plan.week !== null || plan.day !== null || plan.practices !== null
                  || plan.cuisines !== null || plan.dislikes !== null || plan.paceBp !== null;
                onManualForm(hasAnswers
                  ? manualFallbackSettings(base, { ...confirmed, ...(rules.length > 0 ? { dietFlags: rules } : {}) }, plan)
                  : undefined);
              }}>Use step-by-step form</Button>}
          </div>}
    </div>}
    {dockMode && <div className={styles.dockRow}>
      <OnboardingDock mode={dockMode} reduce={reduce} voiceOnly={beat === "facts" && askingField !== null}
        value={typed} onChange={(v) => { setTyped(v); if (composerNote) setComposerNote(null); }}
        onSubmit={(t) => void submitTyped(t)} listening={reading || dictation.locked}
        onMicTap={dictation.available ? dictation.toggle : undefined} micLabel="Say it"
        micActive={dictation.mode === "stop"} micBusy={dictation.mode === "busy"} micSeconds={dictation.secondsLeft} micDisabled={reading}
        placeholder={beat === "opener" ? "Or type your answer" : askingField ? (TYPE_HINT[askingField] ?? "Or type it") : "Type to change anything"}
        confirmLabel={beat === "reward" ? (saveFailed && !saving ? "Try again" : "Use this plan") : starterFree ? "Done" : `Done · ${selectedStarterIds.length} loved`}
        confirmStatus={saving || confirmingFoods ? "pending" : undefined}
        onConfirm={() => { if (beat === "reward") handleComplete(); else if (beat === "foods" && foodsReady) void confirmFoodsAndAdvance(); }}
        escapeLabel="Pick for me" onEscape={beat === "foods" ? pickForMe : () => advance("reward")} />
    </div>}
    <AnimatePresence>{saving && <SavingStage key="saving" title={saving.title} step={saving.step} />}</AnimatePresence>
  </div>;
}
