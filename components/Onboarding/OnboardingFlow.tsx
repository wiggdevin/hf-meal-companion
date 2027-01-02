"use client";

import { OwnAgentStage } from "@/components/dash/AgentStage";
import { refusalMessage } from "@/lib/targets/refusal";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { ActivityStep, BodyStep, GoalStep, PlanStep, PreferencesStep } from "./OnboardingSteps";
import { createOnboardingState, missingProfileFields, normalizePreferenceFlags, onboardingReducer, PREFERENCE_FLAGS, previewCompletedSettings,
  type OnboardingAction, type OnboardingState, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { AdultOnlyError, paceAllowed, safetyConditionEntries } from "@/lib/profile/rate-eligibility";
import { TargetSaveRefusedError } from "@/lib/targets/client";
import { todayIso } from "@/lib/settings/date";
import { loadOnboardingSettings, ONBOARDING_SYNC_WARNING, planWeighInKg, starterRules } from "@/lib/profile/onboarding-client";
import { partialSettingsFromManualState } from "@/lib/onboarding/prefill";
import { classifyDietaryPreferences, createPreferenceClassifier, type PreferenceClassifier, type PrefsResponse } from "@/lib/profile/prefs-client";
import type { DietaryTextOffer } from "@/components/ui/DietaryTextHint";
import { parseCookingEffort, type CookingEffort } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { starterReadiness } from "@/lib/foods/starter-availability";
import { mealCountFor } from "@/lib/plan";
import { persistStarterSelection, STARTER_RULE_CHANGED_ERROR } from "@/lib/foods/starter-client";
import type { Starter, StarterMark } from "@/lib/foods/starter";
import CloseButton from "@/components/ui/CloseButton";
import { SPRINGS } from "@/lib/design/motion";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { keyBelongsTo, nextTrapFocus } from "@/lib/dom/sheet-a11y";
import Notice from "@/components/ui/Notice";
import HalalKosherNote from "@/components/HalalKosherNote";
import StillBlocked from "@/components/StillBlocked";
import type { RulesLeft } from "@/lib/profile/choice-rules";
import Button from "@/components/ui/Button";
import HfLogo from "@/components/brand/HfLogo";
import { persistTribeBestEffort, readStashedTribePreference, stashTribePreference, type TribeChoice } from "@/components/social/tribe-preference";
import SafetyRound from "./beats/SafetyRound";
import MinorStop from "./beats/MinorStop";
import { useStoredEligibility } from "./v2/stored-eligibility";
import { safetyAnswersFrom, type SafetyRound as SafetyRoundAnswer } from "./v2/plan-answers";
import { legacyEligibility, legacyMinor, needsBirthDate } from "./legacy-eligibility";
import DeviceStep, { type DeviceCapability } from "./DeviceStep";
import FoodsStep from "./FoodsStep";
import CuisineStep, { CUISINE_STEP_TITLE, useCuisineStep } from "./CuisineStep";
import { useStarterStep } from "./useStarterStep";
import { useOnboardingFoodAccess } from "./useOnboardingFoodAccess";
import { useOnboardingPersistence } from "./useOnboardingPersistence";
import { OnboardingSignOutButton, OnboardingSignOutNotice, useOnboardingSignOut } from "./OnboardingSignOut";
import TribeSelector from "./TribeSelector";

const STEPS = ["Body", "Activity", "Goal", "Dietary preferences", "Foods", "Your plan"] as const;
const BODY_FIELDS = new Set(["sex", "birth year", "height", "weight"]);
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DRAFT_NAME = "onboarding-legacy-draft"; const DRAFT_MAX_AGE_MS = 21 * 24 * 60 * 60 * 1000;
const LEGACY_CONSTRAINT_WARNING = "Your allergy rules didn’t save. Tap Continue to try again.";
export const SAFETY_SAVE_WARNING = "Couldn’t save your health answers. Try again.";
export const isBodyStepComplete = (s: OnboardingState, today: string = todayIso()) => !missingProfileFields(s).some((f) => BODY_FIELDS.has(f)) && !needsBirthDate(s, today);
export const isNextDisabled = (step: number, saving: boolean, classifying: boolean, bodyComplete: boolean, answered = { activity: true, goal: true }) =>
  saving || (step === 0 && !bodyComplete) || (step === 1 && !answered.activity) || (step === 2 && !answered.goal) || (step === 3 && classifying);
export const OnboardingNotice = ({ message }: { message: string | null }) => (message ? <Notice tone="error" title={message} /> : null);

/** A rule saved after the draft was written stays on, and one taken off since then stays off. Only a tap in the draft changes a rule it already showed. */
function draftRules(saved: Partial<OnboardingState>, now: readonly PreferenceFlag[]): Pick<OnboardingState, "flags" | "userOverrides"> {
  const [drafted, shown] = [normalizePreferenceFlags(saved.flags), normalizePreferenceFlags(saved.savedFlags)];
  const taps = Object.entries(saved.userOverrides ?? {});
  const [on, off] = [true, false].map((v) => normalizePreferenceFlags(taps.filter((tap) => tap[1] === v).map((tap) => tap[0])));
  const keptOff = off.filter((f) => !on.includes(f) && (shown.includes(f) || !now.includes(f)));
  return {
    flags: PREFERENCE_FLAGS.filter((f) => on.includes(f) || (!keptOff.includes(f) && (now.includes(f) || (drafted.includes(f) && !shown.includes(f))))),
    userOverrides: Object.fromEntries([...on.map((f) => [f, true]), ...keptOff.map((f) => [f, false])]),
  };
}
export function readLegacyDraft(handle: AccountHandle, fresh: OnboardingState, now = Date.now()): OnboardingState | null {
  try {
    const raw = readAccountItem(handle, DRAFT_NAME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; state?: unknown };
    const savedAt = typeof parsed.savedAt === "number" ? parsed.savedAt : NaN;
    if (!Number.isFinite(savedAt) || now - savedAt > DRAFT_MAX_AGE_MS) return null;
    const draft = parsed.state;
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
    const saved = draft as Partial<OnboardingState>;
    const body = saved.body && typeof saved.body === "object" && !Array.isArray(saved.body) ? { ...fresh.body, ...saved.body } : fresh.body;
    const step = typeof saved.step === "number" && Number.isInteger(saved.step) ? Math.max(0, Math.min(2, saved.step)) : fresh.step;
    const prefsText = (saved.prefsText ?? "") === (saved.savedText ?? "") ? fresh.prefsText : saved.prefsText ?? "";
    return { ...fresh, ...saved, ...draftRules(saved, fresh.savedFlags ?? []), savedFlags: fresh.savedFlags,
      savedText: fresh.savedText, prefsText, body, step };
  } catch { return null; }
}
const writeLegacyDraft = (handle: AccountHandle, state: OnboardingState) => {
  try { writeAccountItem(handle, DRAFT_NAME, JSON.stringify({ savedAt: Date.now(), state })); } catch { /* account switched */ }
};
class Blocked extends Error {}
const isAdultOnly = (error: unknown) =>
  error instanceof AdultOnlyError || (error instanceof TargetSaveRefusedError && error.code === "adult_only");

export default function OnboardingFlow({
  initial = 0, returnTo = "/", initialSettings, onDraftChange, onFinished, onClose, deviceCapability, offerDevice = true,
}: {
  initial?: number; returnTo?: string; initialSettings?: Settings; onDraftChange?: (partial: Partial<Settings>) => void;
  onFinished?: () => void; onClose?: () => void; deviceCapability?: DeviceCapability; offerDevice?: boolean;
}) {
  const [reduceMotion, present] = [useReducedMotion(), useIsPresent()];
  const embedded = onFinished !== undefined; const keepsDraft = !embedded && initialSettings === undefined;
  const rootRef = useRef<HTMLDivElement>(null); const mainRef = useRef<HTMLElement>(null); const headingRef = useRef<HTMLHeadingElement>(null);
  const draftHandle = useRef<AccountHandle | null>(null); const footerRef = useRef<HTMLElement>(null);
  const leaveTo = useRef<(() => void) | null>(null); const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [restored, setRestored] = useState(false); const [edited, setEdited] = useState(false);
  const [confirmSkipAt, setConfirmSkipAt] = useState<string | null>(null); const [leaving, setLeaving] = useState(false);
  const [classifying, setClassifying] = useState(false); const [tribe, setTribe] = useState<TribeChoice | null>(null);
  const [rulesLeft, setRulesLeft] = useState<RulesLeft | null>(null);
  const [showDevice, setShowDevice] = useState(false); const [safetyOpen, setSafetyOpen] = useState(false);
  const [cookingEffortSuggestion, setCookingEffortSuggestion] = useState<CookingEffort | null>(null);
  const [dietaryHintOffer, setDietaryHintOffer] = useState<DietaryTextOffer | null>(null);
  const [safetyRound, setSafetyRound] = useState<SafetyRoundAnswer | null>(null); const [serverMinor, setServerMinor] = useState(false);
  const [base, setBase] = useState<Settings | null>(initialSettings ?? null);
  const [state, rawDispatch] = useReducer(
    (cur: OnboardingState | null, a: OnboardingAction) => (a.type === "replace" ? a.state : cur ? onboardingReducer(cur, a) : cur),
    initialSettings ? createOnboardingState(initialSettings, initial) : null,
  );
  const [dispatch] = useState(() => (a: OnboardingAction) => { if (a.type !== "replace" && a.type !== "step") setEdited(true); rawDispatch(a); });
  const router = useRouter(); const { device } = useCapabilities(); const activeDeviceCapability = deviceCapability ?? device;
  const feedback = useActionFeedback(); const saving = feedback.phase === "pending"; const signOut = useOnboardingSignOut(saving);
  const persistence = useOnboardingPersistence(); const completed = persistence.completed;
  const dietaryHintSequence = useRef(0);
  const dietaryHintText = useRef<string | null>(null);
  // Refs are read only inside the async callback, never during render.
  // eslint-disable-next-line react-hooks/refs
  const [classifier] = useState<PreferenceClassifier>(() => {
    let pendingEffort: CookingEffort | null = null;
    return createPreferenceClassifier(
      (flags, drop) => { dispatch({ type: "merge_flags", flags, drop }); setCookingEffortSuggestion(pendingEffort); },
      setClassifying,
      async (text) => {
        const seq = ++dietaryHintSequence.current;
        const result = await classifyDietaryPreferences(text) as (PrefsResponse & { cookingEffortSuggestion?: unknown }) | null;
        if (seq === dietaryHintSequence.current) {
          dietaryHintText.current = text;
          setDietaryHintOffer(result?.route === "local" ? result.offer ?? null : null);
        }
        pendingEffort = result?.jev ? parseCookingEffort(result.cookingEffortSuggestion) : null;
        return result;
      },
    );
  });
  useEffect(() => {
    if (dietaryHintText.current !== null && state?.prefsText !== dietaryHintText.current) {
      dietaryHintText.current = null; setDietaryHintOffer(null);
    }
  }, [state?.prefsText]);

  const stored = useStoredEligibility(true);
  const refreshStored = stored.refresh;
  const lastStep = useRef<number | null>(state?.step ?? null);
  useEffect(() => {
    const now = state?.step ?? null;
    const entered = now === 5 && lastStep.current !== null && lastStep.current !== 5;
    lastStep.current = now;
    if (entered) void refreshStored();
  }, [state?.step, refreshStored]);

  const foodAccess = useOnboardingFoodAccess(state);
  const optionalFoods = foodAccess.status === "pilot";
  const pendingConditions = useMemo(() => safetyConditionEntries(safetyAnswersFrom(safetyRound)), [safetyRound]);
  const starter = useStarterStep(state, foodAccess.status === "legacy", { pendingConditions,
    savedText: base?.onboardedAt ? base.dietPrefs?.text ?? "" : undefined });
  // An account that finished setup and has its own foods: save only what the person adds now.
  const settled = starter.settled;
  const cuisine = useCuisineStep(state?.step ?? 0);

  useEffect(() => {
    if (initialSettings) return;
    let live = true;
    void loadOnboardingSettings().then((settings) => {
      if (!live) return;
      setBase(settings); setTribe(readStashedTribePreference());
      const fresh = createOnboardingState(settings, initial);
      const handle = keepsDraft ? currentAccountOrNull() : null;
      draftHandle.current = handle;
      const draft = handle ? readLegacyDraft(handle, fresh) : null;
      if (draft) setRestored(true);
      dispatch({ type: "replace", state: draft ?? fresh });
    });
    return () => { live = false; };
  }, [initial, initialSettings, keepsDraft, dispatch]);
  useEffect(() => {
    if (draftHandle.current && state && (edited || restored || state.step > 0)) writeLegacyDraft(draftHandle.current, state);
  }, [state, edited, restored]);
  useEffect(() => {
    if (state && onDraftChange) onDraftChange(partialSettingsFromManualState(base, state));
  }, [base, state, onDraftChange]);

  const safetyScreen = state?.step === 2 && (safetyRound === null || safetyOpen);
  const stepKey = state ? `${state.step}:${cuisine.at ? "c" : ""}:${safetyScreen ? "s" : ""}` : null;
  const confirmSkip = confirmSkipAt !== null && confirmSkipAt === stepKey;
  // "Skip for now" and "Keep going" take each other's place: focus goes to the one that is shown.
  const swapped = useRef(false);
  useEffect(() => {
    if (swapped.current) footerRef.current?.querySelector<HTMLElement>("[data-skip-swap]")?.focus();
    swapped.current = false;
  }, [confirmSkipAt]);
  // A skip that fails has taken its button away for a moment, and focus with it.
  const skipped = useRef(false);
  useEffect(() => {
    if (saving || !skipped.current) return;
    skipped.current = false; footerRef.current?.querySelector<HTMLElement>("[data-skip-swap]")?.focus();
  }, [saving]);
  const shownStep = useRef<string | null>(null);
  useEffect(() => {
    if (stepKey === null) return;
    const before = shownStep.current; shownStep.current = stepKey;
    if (before === null || before === stepKey) return;
    mainRef.current?.scrollTo?.({ top: 0 }); headingRef.current?.focus({ preventScroll: true });
  }, [stepKey]);

  const loaded = base !== null && state !== null;
  useEffect(() => {
    const root = rootRef.current;
    if (!embedded || !loaded || !root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
    const unlock = lockBodyScroll(document.body);
    return () => {
      unlock();
      const active = document.activeElement;
      if (!active || active === document.body || root.contains(active)) opener?.focus?.({ preventScroll: true });
    };
  }, [embedded, loaded]);
  useEffect(() => () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); }, []);

  if (!base || !state) return null;
  const currentBase = base;
  const currentState = state;

  const settleLeave = () => { const then = leaveTo.current; if (!then) return; leaveTo.current = () => undefined; if (leaveTimer.current) clearTimeout(leaveTimer.current); then(); };
  const leave = (then: () => void) => { if (leaveTo.current) return; leaveTo.current = then; if (reduceMotion) { settleLeave(); return; } setLeaving(true); leaveTimer.current = setTimeout(settleLeave, 700); };
  const lookAround = () => (embedded ? leave(onClose ?? onFinished ?? (() => undefined)) : void skip());
  const finish = () => (onFinished ? leave(onFinished) : router.replace(returnTo));
  const jumpToRuleEditor = () => {
    const input = document.getElementById("dietary-profile-search");
    input?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" }); (input as HTMLInputElement | null)?.focus({ preventScroll: true });
  };

  async function next() {
    if (currentState.step === 3 && !cuisine.at) await classifier.run(currentState.prefsText);
    if (!cuisine.forward()) dispatch({ type: "step", value: currentState.step + 1 });
  }
  // Back is off once the plan is written, so a changed rule puts the person on Foods itself.
  const ruleChanged = () => { dispatch({ type: "step", value: 4 }); return new Blocked(STARTER_RULE_CHANGED_ERROR); };
  async function preflightFoods(): Promise<{ marks: Record<string, StarterMark>; choices: Starter[] }> {
    const fresh = await starter.reread();
    if (!fresh) throw new Blocked("Couldn’t verify your food rules. Go back to Foods and retry.");
    const allowed = new Set(fresh.map((i) => i.id));
    const picked = Object.entries(settled ? starter.changes : starter.marks);
    if (picked.some(([id, m]) => m === "eats" && !allowed.has(id))) throw ruleChanged();
    const marks = Object.fromEntries(picked.filter(([, m]) => m === "eats" || m === "avoid"));
    // The two-per-group minimum is for a first set of foods, so an addition is checked on its own.
    if (settled) return { marks, choices: fresh.filter((i) => marks[i.id] === "eats") };
    if (!starterReadiness(marks, fresh, plannedCount).ready) throw ruleChanged();
    return { marks, choices: fresh };
  }
  async function writeFoods(foods: { marks: Record<string, StarterMark>; choices: Starter[] }) {
    if (Object.keys(foods.marks).length > 0) await persistStarterSelection(foods.marks, foods.choices, undefined, "reviewed", starterRules(currentState));
    await starter.saveUnticked();
    persistence.markFoodsSaved();
  }
  async function savePlan() {
    if (!completed && !planReady) {
      throw new Blocked(optionalFoods ? "Couldn’t verify your food rules. Retry on Foods."
        : "This plan needs more selected foods. Go back to Foods or choose fewer meals.");
    }
    let foodsSatisfied = persistence.foodsSaved;
    if (!completed) {
      const access = await foodAccess.revalidate();
      if (access === "review" || access === "unavailable" || access === "checking") throw new Blocked("Couldn’t verify your food rules. Go back to Foods and retry.");
      if (access === "legacy" && !starterSelectionReady) throw new Blocked("Go back to Foods and choose foods for your plan.");
      const rules = starterRules(currentState);
      const foods = access === "legacy" && !foodsSatisfied ? await preflightFoods() : null;
      let result: Awaited<ReturnType<typeof persistence.persistCompleted>>;
      try {
        result = await persistence.persistCompleted(null, cuisine.withCuisines(currentBase), currentState,
          undefined, undefined, safetyAnswersFrom(safetyRound), undefined, planEligibility,
          { deferStamp: true, ...(currentBase.onboardedAt ? { opened: currentBase } : {}) });
      } catch (error) {
        if (!isAdultOnly(error)) throw error;
        setServerMinor(true); throw new Blocked(new AdultOnlyError().message);
      }
      if (result.profileWritten === false) throw new Blocked(SAFETY_SAVE_WARNING);
      if (tribe) void persistTribeBestEffort(tribe);
      if (access === "pilot") { foodsSatisfied = true; persistence.markFoodsSaved(); }
      if (!result.constraintsSaved) throw new Blocked(LEGACY_CONSTRAINT_WARNING);
      // A rule that arrived while the plan was saving: the foods are checked against it before they are written.
      if (foods) { await writeFoods(starterRules(currentState).some((r) => !rules.includes(r)) ? await preflightFoods() : foods); foodsSatisfied = true; }
    } else if (!persistence.constraintsSaved && !await persistence.retryConstraints(currentState.flags)) {
      throw new Blocked(LEGACY_CONSTRAINT_WARNING);
    }
    if (!foodsSatisfied) await writeFoods(await preflightFoods());
    await persistence.flushStamp();
    if (!await persistence.drainAndMirror()) throw new Blocked(ONBOARDING_SYNC_WARNING);
  }
  const clearDraft = () => { if (draftHandle.current) removeAccountItem(draftHandle.current, DRAFT_NAME); };
  async function save() {
    setConfirmSkipAt(null);
    const outcome = await feedback.run(savePlan, {
      kind: "commit", key: "save",
      failureMessage: (c) => (c instanceof Blocked ? c.message : refusalMessage(c, "Couldn’t save your plan. Try again.")),
    });
    if (!outcome.ok) return;
    clearDraft();
    const left = persistence.takeRulesLeft();
    if (left) setRulesLeft(left); else goOn();
  }
  function goOn() {
    if (offerDevice && activeDeviceCapability?.enabled) setShowDevice(true); else finish();
  }
  async function skip() {
    setConfirmSkipAt(null); persistence.markSkipTried(); skipped.current = true;
    const outcome = await feedback.run(async () => {
      await persistence.persistSkip(currentBase);
      if (!await persistence.drainAndMirror()) throw new Blocked(ONBOARDING_SYNC_WARNING);
    }, { kind: "commit", key: "skip", failureMessage: (c) => (c instanceof Blocked ? c.message : "Couldn’t finish setup. Try again.") });
    if (outcome.ok) { clearDraft(); finish(); }
  }
  const requestSkip = () => {
    if ((edited || restored || currentState.step > 0) && !persistence.hasTriedSkip() && !confirmSkip) {
      swapped.current = true; setConfirmSkipAt(stepKey); footerRef.current?.scrollIntoView?.({ block: "nearest" }); return;
    }
    void skip();
  };
  const keepGoing = () => { swapped.current = true; setConfirmSkipAt(null); };
  const requestClose = () => {
    if (deviceShown) { finish(); return; }
    if (embedded) { leave(onClose ?? onFinished ?? (() => undefined)); return; }
    if (saving) return;
    if (completed) void save(); else if (minorStop) lookAround(); else requestSkip();
  };
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!keyBelongsTo(e.target, e.currentTarget)) return;
    if (e.key === "Escape") {
      // On the skip question Escape is "Keep going": one key never throws the answers away.
      e.preventDefault(); if (confirmSkip) keepGoing(); else requestClose();
    }
    else if (e.key === "Tab" && embedded) {
      const els = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => keyBelongsTo(el, e.currentTarget));
      const target = nextTrapFocus(els, document.activeElement as HTMLElement | null, e.shiftKey);
      if (target) { e.preventDefault(); target.focus(); }
    }
  }

  const step = currentState.step;
  const today = todayIso();
  const pace = legacyEligibility(safetyRound, stored);
  const planEligibility = pace.eligibility;
  const minorStop = step > 0 && (serverMinor || legacyMinor(currentState, today, planEligibility));
  const incomplete = missingProfileFields(currentState, planEligibility).length > 0;
  const weighInKg = step < 4 || incomplete ? null : planWeighInKg(currentBase, currentState);
  const preview = incomplete || minorStop ? null : previewCompletedSettings(currentBase, currentState, new Date(), planEligibility, weighInKg);
  const plannedCount = preview ? mealCountFor(preview) : 0;
  const showSafety = step === 2 && !minorStop && (safetyRound === null || safetyOpen);
  const paceNote = !(currentState.goal === "lose_fat" || currentState.goal === "gain_muscle") || pace.check === "answered" ? null
    : pace.check === "unanswered"
      ? <Notice tone="attention" title="Answer the health questions to set a pace. Until then this plan keeps your calories about where you burn."
          action={{ label: "Answer them", onClick: () => { setSafetyOpen(true); dispatch({ type: "step", value: 2 }); } }} />
      : stored.status === "failed"
        ? <Notice tone="attention" title="Couldn’t check your saved health answers, so this plan keeps your calories about where you burn."
            action={{ label: "Retry", onClick: () => { void stored.refresh(); } }} />
        : <p role="status" className="m-0 text-caption text-graphite">Checking your saved health answers…</p>;
  const readiness = starter.choices ? starterReadiness(starter.marks, starter.choices, plannedCount) : null;
  const starterSelectionReady = readiness !== null && (settled || readiness.ready);
  const proteinAvailability = readiness && settled ? undefined : readiness?.proteins ?? null;
  const planReady = optionalFoods || (foodAccess.status === "legacy" && starterSelectionReady);
  const deviceShown = showDevice && activeDeviceCapability?.enabled === true;
  const hidden = { y: "100%" };
  const exitAnim = { ...SPRINGS.smooth, visualDuration: 0.32 };

  return (
    <motion.div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} role={embedded ? "dialog" : undefined}
      aria-modal={embedded ? true : undefined} aria-label={embedded ? "Profile setup" : undefined} className="fixed inset-0 z-50 outline-none"
      inert={leaving || !present} aria-hidden={leaving || !present ? true : undefined}
      initial={embedded && !reduceMotion ? hidden : false} animate={leaving ? hidden : { y: 0 }}
      exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { ...hidden, transition: exitAnim }}
      transition={leaving ? exitAnim : SPRINGS.smooth} onAnimationComplete={() => { if (leaving) settleLeave(); }}>
    {deviceShown && activeDeviceCapability
      ? <DeviceStep capability={activeDeviceCapability} returnTo={returnTo} onFinish={finish} showSignOut={!embedded} />
      : <main ref={mainRef} className="fixed inset-0 z-50 overflow-y-auto bg-paper px-4 text-charcoal"
      style={{ paddingTop: "calc(var(--safe-top) + 16px)", paddingBottom: "calc(var(--safe-bottom) + 16px)" }}>
      <div className="shell mx-auto flex min-h-full w-full max-w-md flex-col">
        <div className="surface flex flex-1 flex-col gap-5 p-4" style={{ background: "var(--color-surface)" }}>
          <header className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <HfLogo variant="horizontal" tone="light" height={24} />
              {!embedded && <OnboardingSignOutButton state={signOut} disabled={saving} />}
            </div>
            {!embedded && <OnboardingSignOutNotice notice={signOut.notice} />}
            <div className="-mr-1 -mt-1 flex items-center justify-between gap-3">
              <p className="m-0 uppercase text-overline text-text-faint">Step {cuisine.position} of {cuisine.total(STEPS.length)}</p>
              <CloseButton onClick={requestClose} disabled={!embedded && saving} />
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-charcoal/10" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: `${(cuisine.position / cuisine.total(STEPS.length)) * 100}%` }} />
            </div>
            <h1 ref={headingRef} tabIndex={-1} className="m-0 outline-none text-display-md font-light leading-none tracking-display-md">
              {cuisine.at ? CUISINE_STEP_TITLE : showSafety ? "Health & allergies" : STEPS[step]}
            </h1>
          </header>
          <div className="min-h-0 flex-1">
            {step === 0 && <BodyStep state={currentState} dispatch={dispatch} />}
            {step === 1 && !minorStop && <ActivityStep state={currentState} dispatch={dispatch} />}
            {minorStop && <MinorStop busy={saving} onBrowse={lookAround} onChangeAge={() => { setServerMinor(false); dispatch({ type: "step", value: 0 }); }} />}
            {showSafety && <SafetyRound initial={safetyRound} onDone={({ rulesEdited, ...round }) => {
              setSafetyRound(round); setSafetyOpen(false); if (rulesEdited) { void stored.refresh(); starter.retry(); }
            }} />}
            {step === 2 && !minorStop && !showSafety && <div className="flex flex-col gap-3">
              <GoalStep state={currentState} dispatch={dispatch} paceHeld={!paceAllowed(pace.known)} />
              <Button variant="ghost" size="sm" className="self-start" onClick={() => setSafetyOpen(true)}>Change your health answers</Button>
            </div>}
            {cuisine.at && !minorStop && <CuisineStep base={currentBase} chosen={cuisine.chosen} onChange={cuisine.setChosen} />}
            {step === 3 && !cuisine.at && !minorStop && <PreferencesStep state={currentState} dispatch={dispatch} classifying={classifying}
              cookingEffort={currentState.cookingEffort} cookingEffortSuggestion={cookingEffortSuggestion}
              onCookingEffortChange={(value) => dispatch({ type: "set_cooking_effort", value })}
              onBlur={() => { void classifier.run(currentState.prefsText); }} dietaryHintOffer={dietaryHintOffer}
              onAddRule={jumpToRuleEditor} onRulesChanged={() => { void stored.refresh(); }} />}
            {step === 4 && !minorStop && <HalalKosherNote flags={currentState.flags} className="mb-3" />}
            {step === 4 && !minorStop && (optionalFoods
              ? <p className="m-0 text-caption text-graphite">You can discover recipes right away. Save ingredients you love as Favored whenever you like.</p>
              : foodAccess.status === "legacy" && starter.choices
                ? <FoodsStep choices={starter.choices} marks={starter.marks} onMark={starter.mark} settled={settled} listed={starter.listed} plannedMeals={plannedCount} safetyAnswered={safetyRound !== null}
                    onRulesConfirmed={async () => { const fresh = await starter.reread(); if (fresh === null) throw new Error("starter reread failed"); void stored.refresh(); }} />
                : (foodAccess.status === "unavailable" || foodAccess.status === "review" || starter.error)
                  ? <Notice tone="attention" title={foodAccess.status === "review" ? "Review your food rules in Foods › Avoids before continuing."
                      : foodAccess.status === "unavailable" ? "Couldn’t verify recipe access or food rules. Retry when you’re online." : starter.error}
                      action={{ label: "Retry", onClick: foodAccess.status === "legacy" ? starter.retry : foodAccess.retry }} />
                  : <p role="status" className="m-0 text-caption text-graphite">Checking your food rules…</p>)}
            {step === 5 && !minorStop && <>
              {/* Once written, Continue only sends what is left, so the plan on screen stays the one that was saved. */}
              <fieldset disabled={saving || completed} className="contents"><PlanStep state={currentState} base={currentBase} dispatch={dispatch} eligibility={planEligibility} weighInKg={weighInKg} paceNote={paceNote}
                proteinAvailability={optionalFoods ? undefined : proteinAvailability}
                starterSelectionReady={optionalFoods ? undefined : starterSelectionReady} optionalFoods={optionalFoods} /></fieldset>
              <div className="mt-4">
                {!embedded && <div className="mb-3"><OwnAgentStage line="This is your agent. Pick a face you like." /></div>}
                <TribeSelector value={tribe} disabled={saving || completed} onChange={(nextTribe) => { setTribe(nextTribe); stashTribePreference(nextTribe); }} />
              </div>
              {rulesLeft && <div className="mt-4"><StillBlocked left={rulesLeft} onDone={goOn} /></div>}
            </>}
          </div>
          <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
          {!minorStop && <footer ref={footerRef} className="flex flex-col gap-2">
            <div className="flex gap-2">
              {step > 0 && <Button variant="tertiary" className="flex-1" disabled={saving || completed}
                onClick={() => { if (!cuisine.back()) dispatch({ type: "step", value: step - 1 }); }}>Back</Button>}
              {step < 5 ? !showSafety && (
                <Button variant="primary" className="flex-1" onClick={() => { void next(); }}
                  disabled={isNextDisabled(step, saving, classifying, isBodyStepComplete(currentState, today),
                    { activity: currentState.activityLevel !== null, goal: currentState.goal !== null })
                    || showSafety || (step === 4 && !optionalFoods && !(foodAccess.status === "legacy" && starterSelectionReady))}>Next</Button>
              ) : (
                <Button variant="primary" confirmLabel="Saved" {...feedback.controlPropsFor("save")}
                  className={`flex-1 ${feedback.controlPropsFor("save").className}`}
                  disabled={saving || incomplete || (!completed && (!planReady || !preview))} onClick={() => { void save(); }}>
                  {completed ? "Continue" : "Use this plan"}
                </Button>
              )}
            </div>
            {confirmSkip && !completed
              ? <div role="group" aria-label="Skip setup" className="flex flex-col gap-2">
                  <p id="skip-setup-question" className="m-0 text-center text-caption text-graphite">Skip setup? Your answers won’t be saved.</p>
                  <div className="flex gap-2">
                    <Button variant="tertiary" className="flex-1" data-skip-swap aria-describedby="skip-setup-question" disabled={saving}
                      onClick={keepGoing}>Keep going</Button>
                    <Button variant="ghost" {...feedback.controlPropsFor("skip")} className={`flex-1 ${feedback.controlPropsFor("skip").className}`}
                      disabled={saving} onClick={() => { void skip(); }}>Skip setup</Button>
                  </div>
                </div>
              : embedded ? <Button variant="ghost" block disabled={saving || completed} onClick={requestClose}>Cancel</Button>
                : <Button variant="ghost" block data-skip-swap {...feedback.controlPropsFor("skip")} disabled={saving || completed} onClick={requestSkip}>Skip for now</Button>}
          </footer>}
        </div>
      </div>
    </main>}
    </motion.div>
  );
}
