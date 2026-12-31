"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountKey, useAccountKey } from "@/components/Onboarding/v2/account-key";
import { RATE_HOLDS, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { defaultReads, readStoredEligibility, type StoredEligibilityReads } from "@/lib/profile/stored-eligibility";

export { readStoredEligibility };

export const serverHeldEligibility = (eligibility: TargetEligibility, serverHeld: boolean): TargetEligibility =>
  serverHeld && eligibility.holds.length === 0 ? { ...eligibility, holds: ["clinician_diet"] } : eligibility;

export function mergeEligibility(...parts: readonly (TargetEligibility | null | undefined)[]): TargetEligibility {
  const present = parts.filter((p): p is TargetEligibility => !!p);
  return {
    holds: RATE_HOLDS.filter((hold) => present.some((p) => p.holds.includes(hold))),
    minor: present.some((p) => p.minor),
  };
}

type StoredEligibilityState = {
  eligibility: TargetEligibility | null;
  status: "loading" | "ready" | "failed";
  refresh: () => Promise<TargetEligibility | null>;
};

export function useStoredEligibility(enabled: boolean, bump = 0, reads: StoredEligibilityReads = defaultReads): StoredEligibilityState {
  const accountKey = useAccountKey(); const live = useRef(true);
  const [state, setState] = useState<{ key: string | null; eligibility: TargetEligibility | null; status: StoredEligibilityState["status"] }>({ key: null, eligibility: null, status: "loading" });
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const refresh = useCallback(async () => {
    const key = currentAccountKey();
    if (key === null) return null;
    let value: TargetEligibility | null;
    try { value = await readStoredEligibility(reads); } catch { value = null; }
    if (currentAccountKey() !== key) return null;
    if (live.current) setState({ key, eligibility: value, status: value ? "ready" : "failed" });
    return value;
  }, [reads]);
  useEffect(() => { if (enabled) void refresh(); }, [enabled, bump, refresh, accountKey]);
  return state.key !== null && state.key === accountKey
    ? { eligibility: state.eligibility, status: state.status, refresh }
    : { eligibility: null, status: "loading", refresh };
}
