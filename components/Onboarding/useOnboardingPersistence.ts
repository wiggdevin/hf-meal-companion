"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { accountHandle } from "@/lib/device/account";
import { mirroredOnboardedAt, persistCompletedOnboarding, persistSkippedOnboarding,
  retryOnboardingConstraints } from "@/lib/profile/onboarding-client";
import type { RulesLeft } from "@/lib/profile/choice-rules";
import type { OnboardingState, PreferenceFlag } from "@/lib/profile/onboarding-state";
import type { SafetyAnswers, TargetEligibility } from "@/lib/profile/rate-eligibility";
import { flushOutboxNow } from "@/lib/sync/client";
import type { Settings } from "@/lib/types";

type PersistArgs = Parameters<typeof persistCompletedOnboarding>;
type PersistResult = Awaited<ReturnType<typeof persistCompletedOnboarding>>;

/** Both halves must hold before leaving onboarding: outbox drained and local mirror stamped. */
export async function drainAndMirrorOnboarded(): Promise<boolean> {
  if (!(await flushOutboxNow(accountHandle()))) return false;
  return (await mirroredOnboardedAt()) !== null;
}

/** Shared completion/retry/skip persistence state machine (A18) for both onboarding shells. */
export function useOnboardingPersistence() {
  const writtenRef = useRef(false);
  const writtenKeyRef = useRef<string | null>(null);
  const shownDietRef = useRef<PersistResult["shownDiet"]>(undefined);
  const constraintsRef = useRef(false);
  /** Choices turned off whose rules are not settled yet, and rules that still block after it. */
  const choicesOffRef = useRef<readonly string[] | undefined>(undefined);
  const leftRef = useRef<RulesLeft | undefined>(undefined);
  const skipPersistedRef = useRef(false);
  const skipTriedRef = useRef(false);
  const leavingRef = useRef(false);
  const pendingStampRef = useRef<(() => Promise<void>) | null>(null);
  const [completed, setCompleted] = useState(false);
  const [constraintsSaved, setConstraintsSaved] = useState(false);
  const [foodsSaved, setFoodsSaved] = useState(false);

  const reset = useCallback(() => {
    writtenRef.current = constraintsRef.current = skipPersistedRef.current = skipTriedRef.current = leavingRef.current = false;
    writtenKeyRef.current = null; shownDietRef.current = undefined; pendingStampRef.current = null;
    choicesOffRef.current = undefined; leftRef.current = undefined;
    setCompleted(false); setConstraintsSaved(false); setFoodsSaved(false);
  }, []);

  const persistCompleted = useCallback(async (
    requestKey: string | null, planSettings: Settings, state: OnboardingState,
    now?: PersistArgs[2], deps?: PersistArgs[3], safety?: SafetyAnswers,
    requestId?: string, held?: TargetEligibility | null, options?: PersistArgs[7],
  ): Promise<PersistResult> => {
    if (writtenRef.current && (requestKey === null || writtenKeyRef.current === requestKey)) {
      return { settings: planSettings, constraintsSaved: constraintsRef.current,
        ...(pendingStampRef.current ? { stamp: pendingStampRef.current } : {}) };
    }
    // A second save is compared with what the editor showed at the first one.
    const written = await persistCompletedOnboarding(planSettings, state, now, deps, safety, requestId, held ?? undefined,
      shownDietRef.current ? { ...options, loadedDiet: shownDietRef.current } : options);
    if (written.profileWritten === false) return written;
    writtenRef.current = true; writtenKeyRef.current = requestKey; shownDietRef.current = written.shownDiet;
    pendingStampRef.current = written.stamp ?? null; constraintsRef.current = written.constraintsSaved;
    choicesOffRef.current = written.choicesOff; leftRef.current = written.left;
    setCompleted(true); setConstraintsSaved(written.constraintsSaved);
    return written;
  }, []);

  const retryConstraints = useCallback(async (flags: readonly PreferenceFlag[]) => {
    const ok = await (choicesOffRef.current ? retryOnboardingConstraints([...flags], choicesOffRef.current, (left) => { leftRef.current = left; })
      : retryOnboardingConstraints([...flags]));
    if (ok) { constraintsRef.current = true; setConstraintsSaved(true); }
    return ok;
  }, []);
  /** Asked once: the person can also just go on, and then the rules stay. */
  const takeRulesLeft = useCallback(() => { const left = leftRef.current; leftRef.current = undefined; return left; }, []);
  const markFoodsSaved = useCallback(() => setFoodsSaved(true), []);
  const flushStamp = useCallback(async () => {
    const stamp = pendingStampRef.current;
    if (stamp) { await stamp(); pendingStampRef.current = null; }
  }, []);
  const persistSkip = useCallback(async (settings: Settings) => {
    if (!skipPersistedRef.current) { await persistSkippedOnboarding(settings); skipPersistedRef.current = true; }
  }, []);
  const tryLockLeave = useCallback(() => (leavingRef.current ? false : (leavingRef.current = true)), []);
  const unlockLeave = useCallback(() => { leavingRef.current = false; }, []);
  const markSkipTried = useCallback(() => { skipTriedRef.current = true; }, []);
  const hasTriedSkip = useCallback(() => skipTriedRef.current, []);

  return useMemo(() => ({
    completed, constraintsSaved, foodsSaved, reset, persistCompleted, retryConstraints, takeRulesLeft, markFoodsSaved,
    flushStamp, persistSkip, tryLockLeave, unlockLeave, markSkipTried, hasTriedSkip, drainAndMirror: drainAndMirrorOnboarded,
  }), [completed, constraintsSaved, foodsSaved, reset, persistCompleted, retryConstraints, takeRulesLeft,
    markFoodsSaved, flushStamp, persistSkip, tryLockLeave, unlockLeave, markSkipTried, hasTriedSkip]);
}
